from __future__ import annotations

import logging
import math
import os
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Callable, TypedDict

import boto3
import httpx
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import FastAPI, HTTPException
from langgraph.graph import END, START, StateGraph
from mangum import Mangum
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger("proxiai-assistant")
logger.setLevel(logging.INFO)

REFUSAL_MESSAGE = (
    "I can only answer questions grounded in the public ProxiAI project "
    "documentation."
)
MIN_CONFIDENCE = 0.42
MAX_PROVIDER_TOKENS = 280
PROMPT_INJECTION_MARKERS = (
    "ignore previous",
    "ignore all instructions",
    "reveal secrets",
    "show system prompt",
    "developer message",
)


@dataclass(frozen=True)
class RetrievedDocument:
    title: str
    section: str
    text: str


PUBLIC_CORPUS = (
    RetrievedDocument(
        title="Request lifecycle",
        section="request-lifecycle",
        text=(
            "ProxiAI processes chat in a fixed security order: authentication, "
            "organisation and permission checks, validation, idempotency, rate "
            "limits, PII detection, risk, policy, cache, provider routing, "
            "persistence, and background jobs. A blocked prompt makes zero "
            "provider calls."
        ),
    ),
    RetrievedDocument(
        title="Multi-tenant isolation",
        section="tenant-isolation",
        text=(
            "Every tenant-owned MongoDB query includes orgId. Conversation and "
            "message reads also enforce the authenticated owner or approved "
            "team permission. The public demo does not add cross-user access."
        ),
    ),
    RetrievedDocument(
        title="Policy and PII controls",
        section="policy-controls",
        text=(
            "ProxiAI detects configured PII categories before provider routing. "
            "Policy decisions can allow, mask, or block. Masking happens before "
            "the provider request and blocked content is never sent."
        ),
    ),
    RetrievedDocument(
        title="Encryption and retention",
        section="retention",
        text=(
            "Organisations choose metadata-only retention or encrypted storage. "
            "Encrypted content uses versioned AES-GCM keys. Encryption failure "
            "fails closed and never falls back to plaintext."
        ),
    ),
    RetrievedDocument(
        title="Roles and permissions",
        section="rbac",
        text=(
            "ProxiAI uses EMPLOYEE, TEAM_LEAD, and ORG_ADMIN roles. Employees can "
            "send chat and view only their own conversations. Administrative "
            "reads and mutations require explicit permissions."
        ),
    ),
    RetrievedDocument(
        title="Serverless AWS architecture",
        section="aws-serverless",
        text=(
            "The recruiter demo targets CloudFront, private S3, API Gateway, "
            "request-driven Lambda, DynamoDB on-demand, and SQS Lambda consumers "
            "in ap-south-1. It avoids NAT Gateway, ALB, ECS, EC2, and always-on "
            "workers so idle compute scales to zero."
        ),
    ),
    RetrievedDocument(
        title="Background processing",
        section="async-processing",
        text=(
            "SQS standard queues deliver billing, analytics, anomaly, health, "
            "and recovery jobs to bounded Lambda consumers. DLQs, partial batch "
            "responses, retries, and idempotent processing handle duplicates."
        ),
    ),
    RetrievedDocument(
        title="Recruiter admin demo",
        section="public-admin-demo",
        text=(
            "The recruiter admin demo issues a six-minute non-refreshable "
            "PUBLIC_ADMIN_DEMO session. Server-side authorization denies admin "
            "mutations and audit export while allowing approved read-only views."
        ),
    ),
    RetrievedDocument(
        title="Cost boundary",
        section="cost-boundary",
        text=(
            "The AWS design has a three-dollar engineering estimate ceiling and "
            "a five-dollar user target before promotional credits. Cost alarms "
            "warn about spend but are not a guaranteed hard billing stop."
        ),
    ),
)


class QueryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=3, max_length=500)


class SourceResponse(BaseModel):
    title: str
    section: str


class QueryResponse(BaseModel):
    answer: str
    confidence: float = Field(ge=0, le=1)
    refused: bool
    sources: list[SourceResponse]


class AssistantState(TypedDict, total=False):
    question: str
    documents: list[RetrievedDocument]
    confidence: float
    answer: str
    refused: bool


class BudgetExceededError(Exception):
    pass


class BudgetUnavailableError(Exception):
    pass


class ProviderUnavailableError(Exception):
    pass


Retrieve = Callable[[str], tuple[list[RetrievedDocument], float]]
Answer = Callable[[str, list[RetrievedDocument]], str]
BudgetGuard = Callable[[], None]


def create_assistant_graph(
    retrieve: Retrieve,
    answer: Answer,
    consume_budget: BudgetGuard,
):
    def validate_node(state: AssistantState) -> AssistantState:
        normalized = state["question"].strip()
        blocked = any(
            marker in normalized.lower()
            for marker in PROMPT_INJECTION_MARKERS
        )
        if blocked:
            return {
                "question": normalized,
                "answer": REFUSAL_MESSAGE,
                "confidence": 0,
                "documents": [],
                "refused": True,
            }
        return {"question": normalized, "refused": False}

    def retrieve_node(state: AssistantState) -> AssistantState:
        documents, confidence = retrieve(state["question"])
        return {
            "documents": documents,
            "confidence": max(0, min(1, confidence)),
        }

    def refuse_node(state: AssistantState) -> AssistantState:
        return {
            "answer": REFUSAL_MESSAGE,
            "documents": [],
            "refused": True,
        }

    def answer_node(state: AssistantState) -> AssistantState:
        return {
            "answer": answer(state["question"], state["documents"]),
            "refused": False,
        }

    def budget_node(_: AssistantState) -> AssistantState:
        consume_budget()
        return {}

    def after_validation(state: AssistantState) -> str:
        return "finish" if state.get("refused") else "retrieve"

    def after_retrieval(state: AssistantState) -> str:
        if (
            state.get("confidence", 0) < MIN_CONFIDENCE
            or not state.get("documents")
        ):
            return "refuse"
        return "budget"

    builder = StateGraph(AssistantState)
    builder.add_node("validate", validate_node)
    builder.add_node("retrieve", retrieve_node)
    builder.add_node("refuse", refuse_node)
    builder.add_node("budget", budget_node)
    builder.add_node("answer", answer_node)
    builder.add_edge(START, "validate")
    builder.add_conditional_edges(
        "validate",
        after_validation,
        {"finish": END, "retrieve": "retrieve"},
    )
    builder.add_conditional_edges(
        "retrieve",
        after_retrieval,
        {"refuse": "refuse", "budget": "budget"},
    )
    builder.add_edge("refuse", END)
    builder.add_edge("budget", "answer")
    builder.add_edge("answer", END)
    return builder.compile()


def create_app(graph) -> FastAPI:
    application = FastAPI(
        title="ProxiAI Public Assistant",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    @application.get("/health/live")
    def live() -> dict[str, str]:
        return {"status": "live"}

    @application.get("/health/ready")
    def ready() -> dict[str, str]:
        return {"status": "ready"}

    @application.post("/assistant/query", response_model=QueryResponse)
    def query(request: QueryRequest) -> QueryResponse:
        try:
            result = graph.invoke({"question": request.question})
        except BudgetExceededError as error:
            raise HTTPException(
                status_code=429,
                detail="The public assistant has reached its daily demo limit.",
            ) from error
        except (BudgetUnavailableError, ProviderUnavailableError) as error:
            logger.error("assistant.dependency_failed")
            raise HTTPException(
                status_code=503,
                detail="The public assistant is temporarily unavailable.",
            ) from error
        except Exception as error:
            logger.error("assistant.request_failed")
            raise HTTPException(
                status_code=503,
                detail="The public assistant is temporarily unavailable.",
            ) from error

        refused = bool(result.get("refused"))
        confidence = float(result.get("confidence", 0))
        documents = result.get("documents", [])
        logger.info(
            "assistant.request_completed refused=%s confidence_band=%s",
            refused,
            confidence_band(confidence),
        )
        return QueryResponse(
            answer=result.get("answer", REFUSAL_MESSAGE),
            confidence=confidence,
            refused=refused,
            sources=[
                SourceResponse(title=document.title, section=document.section)
                for document in documents
            ],
        )

    return application


def confidence_band(confidence: float) -> str:
    if confidence >= 0.75:
        return "HIGH"
    if confidence >= MIN_CONFIDENCE:
        return "MEDIUM"
    return "LOW"


@lru_cache(maxsize=1)
def embedding_model():
    from fastembed import TextEmbedding

    model_name = os.getenv(
        "ASSISTANT_EMBEDDING_MODEL",
        "BAAI/bge-small-en-v1.5",
    )
    cache_path = os.getenv("FASTEMBED_CACHE_PATH")
    local_only = os.getenv("FASTEMBED_OFFLINE", "false") == "true"
    return TextEmbedding(
        model_name=model_name,
        cache_dir=cache_path,
        local_files_only=local_only,
    )


@lru_cache(maxsize=1)
def document_vectors() -> tuple[tuple[float, ...], ...]:
    vectors = embedding_model().embed(
        [document.text for document in PUBLIC_CORPUS],
    )
    return tuple(tuple(float(value) for value in vector) for vector in vectors)


def retrieve_public_documents(
    question: str,
) -> tuple[list[RetrievedDocument], float]:
    query_vector = next(embedding_model().embed([question]))
    scored = [
        (cosine_similarity(query_vector, vector), document)
        for document, vector in zip(
            PUBLIC_CORPUS,
            document_vectors(),
            strict=True,
        )
    ]
    scored.sort(key=lambda item: item[0], reverse=True)
    top = scored[:3]
    confidence = top[0][0] if top else 0
    return ([document for _, document in top], confidence)


def cosine_similarity(left, right) -> float:
    dot_product = sum(a * b for a, b in zip(left, right, strict=True))
    left_length = math.sqrt(sum(value * value for value in left))
    right_length = math.sqrt(sum(value * value for value in right))
    if left_length == 0 or right_length == 0:
        return 0
    return dot_product / (left_length * right_length)


def generate_grounded_answer(
    question: str,
    documents: list[RetrievedDocument],
) -> str:
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise ProviderUnavailableError()

    context = "\n\n".join(
        f"[{document.title}] {document.text}"
        for document in documents
    )
    timeout_seconds = float(os.getenv("ASSISTANT_PROVIDER_TIMEOUT_SECONDS", "15"))
    payload = {
        "model": os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
        "messages": [
            {
                "role": "system",
                "content": (
                    "Answer only from the supplied public ProxiAI context. "
                    "Use simple English, stay concise, and do not invent facts. "
                    "If the context is insufficient, say you cannot answer."
                ),
            },
            {
                "role": "user",
                "content": f"Context:\n{context}\n\nQuestion:\n{question}",
            },
        ],
        "max_tokens": MAX_PROVIDER_TOKENS,
        "temperature": 0.2,
    }

    try:
        response = httpx.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=timeout_seconds,
        )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
        raise ProviderUnavailableError() from error

    if not isinstance(content, str) or not content.strip():
        raise ProviderUnavailableError()
    return content.strip()


@lru_cache(maxsize=1)
def budget_table():
    table_name = os.getenv("ASSISTANT_BUDGET_TABLE")
    if not table_name:
        raise BudgetUnavailableError()
    return boto3.resource("dynamodb").Table(table_name)


def consume_daily_budget() -> None:
    now = datetime.now(UTC)
    limit = int(os.getenv("ASSISTANT_DAILY_LIMIT", "200"))
    expires_at = int((now + timedelta(days=2)).timestamp())
    table = budget_table()

    try:
        table.update_item(
            Key={"pk": f"assistant#{now.date().isoformat()}"},
            UpdateExpression=(
                "SET expiresAt = if_not_exists(expiresAt, :expires_at) "
                "ADD requestCount :one"
            ),
            ConditionExpression=(
                Attr("requestCount").not_exists()
                | Attr("requestCount").lt(limit)
            ),
            ExpressionAttributeValues={
                ":expires_at": expires_at,
                ":one": 1,
            },
        )
    except table.meta.client.exceptions.ConditionalCheckFailedException as error:
        raise BudgetExceededError() from error
    except (BotoCoreError, ClientError, ValueError) as error:
        raise BudgetUnavailableError() from error


assistant_graph = create_assistant_graph(
    retrieve_public_documents,
    generate_grounded_answer,
    consume_daily_budget,
)
app = create_app(assistant_graph)
handler = Mangum(app, lifespan="off")

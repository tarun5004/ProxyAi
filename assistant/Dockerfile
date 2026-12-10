# syntax=docker/dockerfile:1.7

FROM ghcr.io/astral-sh/uv:0.13.7 AS uv

FROM public.ecr.aws/lambda/python:3.12

COPY --from=uv /uv /bin/uv
COPY pyproject.toml uv.lock ./

RUN uv export --frozen --no-dev --no-emit-project --output-file requirements.txt \
    && uv pip install --system --requirements requirements.txt \
    && rm requirements.txt

COPY src/proxiai_assistant ${LAMBDA_TASK_ROOT}/proxiai_assistant

ENV FASTEMBED_CACHE_PATH=${LAMBDA_TASK_ROOT}/model-cache
RUN python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='BAAI/bge-small-en-v1.5', cache_dir='${FASTEMBED_CACHE_PATH}'); TextEmbedding(model_name='BAAI/bge-small-en-v1.5', cache_dir='${FASTEMBED_CACHE_PATH}', local_files_only=True)"

# Production cannot download model files during a cold start.
ENV FASTEMBED_OFFLINE=true
ENV HF_HUB_OFFLINE=1

CMD ["proxiai_assistant.app.handler"]

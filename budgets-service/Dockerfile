#
# Budgets service image. Build with this directory as the context:
#   docker build -t budgets-service budgets-service
#
# The service keeps its data in one SQLite file, so mount a volume at /data
# and run a single instance. It must only be reachable by the Node app.

FROM python:3.13-slim-bookworm
COPY --from=ghcr.io/astral-sh/uv:0.12.6 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
# Dependencies first, so a source change does not reinstall them.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

RUN useradd --system --uid 10001 budgets \
 && mkdir /data && chown budgets /data
USER budgets
ENV PATH="/app/.venv/bin:$PATH" \
    BUDGETS_DB_PATH=/data/budgets.db \
    BUDGETS_ENV=production
VOLUME /data
EXPOSE 8765
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health', timeout=2)"
# BUDGETS_SERVICE_SECRET is required: with BUDGETS_ENV=production the service
# refuses to start without it.
CMD ["uvicorn", "budgets_service.main:app", "--host", "0.0.0.0", "--port", "8765"]

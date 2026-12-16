FROM ghcr.io/utmstack/utmstack/base-ubuntu:24.04
RUN apt-get update && \
    apt-get install -y ca-certificates curl && \
    update-ca-certificates && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

COPY backend/backend /app/backend
COPY backend/migrations /app/migrations

COPY definitions/filters /utmstack/filters
COPY definitions/rules /utmstack/rules
COPY definitions/compliance /utmstack/compliance
COPY definitions/soar /utmstack/soar
COPY definitions/dashboards /utmstack/dashboards

HEALTHCHECK --start-period=60s --interval=60s --timeout=60s --retries=3 \
  CMD curl -f http://localhost:8080/api/v1/health || exit 1

WORKDIR /app

EXPOSE 8080
CMD ["/app/backend"]

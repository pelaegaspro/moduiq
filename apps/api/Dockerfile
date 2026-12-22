# Multi-stage production Dockerfile for ModuIQ Rust API (`apps/api`)
FROM rust:1.85-slim AS builder

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libssl-dev ca-certificates && \
    rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl && \
    rm -rf /var/lib/apt/lists/* && \
    useradd -m -u 10001 moduiq

WORKDIR /app
COPY --from=builder /app/target/release/moduiq-api /usr/local/bin/moduiq-api
USER moduiq

ENV MODUIQ_ENV=production
ENV API_BIND_ADDR=0.0.0.0:8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/health || exit 1

CMD ["moduiq-api"]

# Stage 1: Build React Web UI
FROM node:20-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci || npm install
COPY web/ ./
RUN npm run build

# Stage 2: Build Go binaries (control plane + CLI) with embedded UI
FROM golang:1.22-alpine AS go-builder
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY migrations/ ./migrations/
COPY --from=web-builder /src/web/dist ./internal/webui/dist
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/testpulse ./cmd/testpulse \
    && CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/testops-cli ./cmd/testops-cli

# Stage 3: Minimal runtime with Hurl + k6 + git
FROM alpine:3.20
RUN apk add --no-cache ca-certificates git curl tzdata
COPY --from=ghcr.io/orange-opensource/hurl:6.0.0 /usr/bin/hurl /usr/local/bin/hurl
COPY --from=grafana/k6:0.55.0 /usr/bin/k6 /usr/local/bin/k6
COPY --from=go-builder /out/testpulse /usr/local/bin/testpulse
COPY --from=go-builder /out/testops-cli /usr/local/bin/testops-cli

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/testpulse"]

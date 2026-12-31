.PHONY: build-web build-go build test run-local clean

build-web:
	cd web && npm install && npm run build
	rm -rf internal/webui/dist && mkdir -p internal/webui/dist
	cp -r web/dist/* internal/webui/dist/

build-go:
	go build -o bin/testpulse ./cmd/testpulse
	go build -o bin/testops-cli ./cmd/testops-cli

build: build-web build-go

test:
	go test -v ./...

run-local:
	go run ./cmd/testpulse

clean:
	rm -rf bin web/dist internal/webui/dist
	mkdir -p internal/webui/dist && touch internal/webui/dist/.gitkeep

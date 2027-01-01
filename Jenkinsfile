pipeline {
  agent {
    label 'testpulse-agent'
  }

  options {
    disableConcurrentBuilds(abortPrevious: true)
  }

  environment {
    TZ              = 'Asia/Shanghai'
    HARBOR_REGISTRY = 'harbor.tapmaster.io'
    IMAGE_REPO      = 'harbor.tapmaster.io/testpulse/testpulse'
    GITOPS_BRANCH   = 'gitops-test'
    GOTOOLCHAIN     = 'local'
  }

  stages {
    stage('Frontend Build (Vite + TS)') {
      steps {
        container('node') {
          sh '''
            set -e
            cd web
            npm ci --prefer-offline --no-audit --no-fund --fetch-retries=5 --fetch-retry-mintimeout=5000
            npm run build
            cd ..
            rm -rf internal/webui/dist && mkdir -p internal/webui/dist
            cp -r web/dist/* internal/webui/dist/
          '''
        }
      }
    }

    stage('Backend Test & CLI Validate (Go)') {
      steps {
        container('go') {
          sh '''
            set -e
            go test -count=1 -v ./...
            go build -o bin/testops-cli ./cmd/testops-cli
            ./bin/testops-cli validate examples/sample-repo/.testops.yaml
          '''
        }
      }
    }

    stage('Build & Push Image to Harbor (Kaniko)') {
      when {
        expression { !env.CHANGE_ID && !env.TAG_NAME && env.BRANCH_NAME == 'main' }
      }
      steps {
        script {
          def gitSha = env.GIT_COMMIT ?: sh(script: 'git rev-parse HEAD 2>/dev/null || true', returnStdout: true).trim()
          def shortSha = gitSha ? gitSha.take(7) : 'unknown'
          env.DEPLOY_IMAGE_TAG = "main-${env.BUILD_NUMBER}-${shortSha}"
          echo "Target Harbor image tag: ${env.IMAGE_REPO}:${env.DEPLOY_IMAGE_TAG}"
          container('kaniko') {
            sh '''
              set -e
              set +x
              HARBOR_USER=$(cat /etc/harbor-auth/username)
              HARBOR_PASS=$(cat /etc/harbor-auth/password)
              mkdir -p /kaniko/.docker
              AUTH=$(printf '%s:%s' "$HARBOR_USER" "$HARBOR_PASS" | base64 | tr -d '\n')
              printf '{"auths":{"%s":{"auth":"%s"}}}\n' "$HARBOR_REGISTRY" "$AUTH" > /kaniko/.docker/config.json
              set -x
              /kaniko/executor \
                --context=dir://. \
                --dockerfile=Dockerfile \
                --build-arg HTTP_PROXY="$HTTP_PROXY" \
                --build-arg HTTPS_PROXY="$HTTPS_PROXY" \
                --build-arg http_proxy="$HTTP_PROXY" \
                --build-arg https_proxy="$HTTPS_PROXY" \
                --digest-file=image-digest.txt \
                --destination=${IMAGE_REPO}:${DEPLOY_IMAGE_TAG}
            '''
          }
        }
      }
    }

    stage('Sign & Verify Image with Cosign') {
      when {
        expression { !env.CHANGE_ID && !env.TAG_NAME && env.BRANCH_NAME == 'main' }
      }
      steps {
        container('node') {
          sh '''
            set -e
            set +x
            HARBOR_USER=$(cat /etc/harbor-auth/username)
            HARBOR_PASS=$(cat /etc/harbor-auth/password)
            DIGEST=$(tr -d '[:space:]' < image-digest.txt)
            echo "Signing ${IMAGE_REPO}@${DIGEST} ..."
            /usr/local/bin/cosign sign --yes \
              --new-bundle-format=false \
              --use-signing-config=false \
              --tlog-upload=false \
              --key /etc/cosign/cosign.key \
              --registry-username "$HARBOR_USER" \
              --registry-password "$HARBOR_PASS" \
              "${IMAGE_REPO}@${DIGEST}"
            echo "Verifying ${IMAGE_REPO}@${DIGEST} ..."
            /usr/local/bin/cosign verify \
              --key /etc/cosign/cosign.pub \
              --insecure-ignore-tlog \
              --registry-username "$HARBOR_USER" \
              --registry-password "$HARBOR_PASS" \
              "${IMAGE_REPO}@${DIGEST}"
          '''
        }
      }
    }

    stage('Update GitOps Manifest (gitops-test)') {
      when {
        expression { !env.CHANGE_ID && !env.TAG_NAME && env.BRANCH_NAME == 'main' }
      }
      steps {
        script {
          def gitSha = env.GIT_COMMIT ?: sh(script: 'git rev-parse HEAD 2>/dev/null || true', returnStdout: true).trim()
          container('node') {
            withEnv([
              "GITHUB_REPO=zrz616/testpulse",
              "GITOPS_BRANCH=${env.GITOPS_BRANCH}",
              "GITOPS_FILE=k8s/kustomization.yaml",
              "IMAGE_TAG=${env.DEPLOY_IMAGE_TAG}",
              "SOURCE_BRANCH=${env.BRANCH_NAME ?: 'main'}",
              "GIT_SHA=${gitSha}"
            ]) {
              sh 'node ci/update-gitops-tag.mjs'
            }
          }
        }
      }
    }
  }

  post {
    failure {
      script {
        if (!env.CHANGE_ID && (env.BRANCH_NAME == 'main' || env.TAG_NAME)) {
          def gitSha = env.GIT_COMMIT ?: sh(script: 'git rev-parse HEAD 2>/dev/null || true', returnStdout: true).trim()
          container('node') {
            withEnv([
              "GIT_BRANCH_NAME=${env.BRANCH_NAME ?: ''}",
              "GIT_SHA=${gitSha}",
              "GITHUB_REPO=zrz616/testpulse"
            ]) {
              sh 'node ci/notify-feishu.mjs'
            }
          }
        }
      }
    }
  }
}

# Run from this folder. `make` starts the app with both scoring modes: server and browser.

PORT ?= 8080
PY := uv run --directory pronscore
MFA_ENV := $(CURDIR)/pronscore/.mfa
MFA_ROOT := $(CURDIR)/pronscore/.mfa-root
# Homebrew's rustup keeps cargo off the PATH
CARGO := PATH="$(shell brew --prefix rustup 2>/dev/null)/bin:$$HOME/.cargo/bin:$$PATH" cargo
WASM_BINDGEN := $(shell command -v wasm-bindgen 2>/dev/null || echo $$HOME/.cargo/bin/wasm-bindgen)
PARITY_DIR := $(CURDIR)/target/parity
LIMIT ?= 20
MODEL := models/model_int8.onnx
MODEL_URL := https://huggingface.co/Dayfob/wav2vec2-xlsr-53-espeak-cv-ft-onnx/resolve/a1d9b48992586e2d6c5b31e27bd3124d2a90277d/model_int8.onnx
MODEL_SHA256 := ccc9099a2609c587bc0f37530bd4c3e090b8cdcdae51c9a8b0ea9cab0510609c

.DEFAULT_GOAL := start
.PHONY: start setup model static browser wasm scoring-data parity compare test test-integration content content-dry timings mfa-setup help

start: setup content-dry browser ## Start the app with both scoring modes on http://localhost:8080 (default)
	$(PY) pronscore serve --port $(PORT)

setup: ## Install anything missing: espeak-ng, ffmpeg, Python packages
	@command -v uv >/dev/null || { echo "uv is missing. Install it: brew install uv"; exit 1; }
	@command -v espeak-ng >/dev/null || brew install espeak-ng
	@command -v ffmpeg >/dev/null || brew install ffmpeg
	uv sync --directory pronscore

static: content-dry browser ## Start without the Python server: browser scoring only
	python3 app/serve.py $(PORT)

browser: wasm app/vendor/ort model scoring-data ## Build everything browser scoring needs

model: $(MODEL) ## Download the browser scoring model (339 MiB, once)

$(MODEL):
	@mkdir -p $(@D)
	curl -fL --retry 3 -o $@.part $(MODEL_URL)
	echo "$(MODEL_SHA256)  $@.part" | shasum -a 256 -c -
	mv $@.part $@

wasm: ## Compile the Rust scorer to WebAssembly
	$(CARGO) build --release -p engine-web --target wasm32-unknown-unknown
	$(WASM_BINDGEN) --target web --no-typescript --out-dir app/scoring/pkg target/wasm32-unknown-unknown/release/engine_web.wasm

web/node_modules: web/package-lock.json
	npm ci --prefix web
	@touch $@

app/vendor/ort: web/node_modules web/vendor.mjs
	node web/vendor.mjs
	@touch $@

scoring-data: setup content-dry model ## Rebuild app/scoring-data.json (expected sounds for browser scoring)
	$(PY) python -m pronscore.scoring_data ../app

parity: browser ## Check that the browser scorer reproduces the server's reports
	rm -rf $(PARITY_DIR)
	$(PY) python -m pronscore.parity ../app $(PARITY_DIR)
	node web/parity.mjs $(PARITY_DIR)

compare: browser ## Compare server and browser results on LIMIT reference clips (default 20)
	rm -rf $(PARITY_DIR)
	$(PY) python -m pronscore.parity ../app $(PARITY_DIR) $(LIMIT)
	node web/parity.mjs $(PARITY_DIR) --int8

test: setup ## Run the fast unit tests
	$(PY) pytest tests/unit
	$(CARGO) test
	node --test web/*.test.mjs

test-integration: setup ## Run the tests with the real model (some are known to fail)
	$(PY) pytest -m integration -s

tools/content/node_modules: tools/content/package-lock.json
	npm ci --prefix tools/content
	@touch $@

timings: setup mfa-setup ## Rebuild app/word-timings.json (run after new audio)
	$(PY) python -m pronscore.word_timings ../app

mfa-setup: $(MFA_ROOT)/.ready ## Install Montreal Forced Aligner and its French models (about 1.6 GB)

$(MFA_ENV)/bin/mfa:
	@command -v conda >/dev/null || { echo "conda is missing. Install it: brew install --cask miniforge"; exit 1; }
	conda create -y -p $(MFA_ENV) --override-channels -c conda-forge --solver libmamba montreal-forced-aligner

$(MFA_ROOT)/.ready: | $(MFA_ENV)/bin/mfa
	for kind in acoustic dictionary g2p; do \
		MFA_ROOT_DIR=$(MFA_ROOT) PATH="$(MFA_ENV)/bin:$$PATH" mfa model download $$kind french_mfa || exit 1; \
	done
	@touch $@

content-dry: tools/content/node_modules ## Rewrite app/content.json and count missing clips (no API calls)
	node tools/content/build-content.mjs --dry

content: tools/content/node_modules ## Generate missing audio with ElevenLabs (uses paid credits)
	node --env-file=.env.local tools/content/build-content.mjs

help: ## List the commands
	@awk -F':.*## ' '/^[a-z-]+:.*## / { printf "  make %-18s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

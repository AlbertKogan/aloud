#!/usr/bin/env python3
"""Static dev server, no Python scoring: only browser scoring works. usage: python3 app/serve.py [port]
Microphone needs a secure context: localhost works; iPhone needs HTTPS."""
import sys, http.server, os
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
APP = os.path.dirname(os.path.abspath(__file__))
MODEL = os.path.join(APP, "..", "models", "model_int8.onnx")
class H(http.server.SimpleHTTPRequestHandler):
    # Module scripts and wasm need the right types on every Python version.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".wasm": "application/wasm"}
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        # Cross-origin isolation lets browser scoring run the model on several threads.
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()
    def translate_path(self, path):
        # The one file served from outside the app folder.
        if path.split("?")[0] == "/models/model_int8.onnx":
            return MODEL
        return super().translate_path(path)
os.chdir(APP)
class Server(http.server.ThreadingHTTPServer):
    # A page opens many connections at once; the default queue of 5 resets some of them.
    request_queue_size = 128
Server(("0.0.0.0", port), H).serve_forever()

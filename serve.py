import http.server
import os
import socketserver
import sys
import threading
import webbrowser

args = [a for a in sys.argv[1:] if a != "--open"]
OPEN_BROWSER = "--open" in sys.argv[1:]
PORT = int(args[0]) if args else 8080
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
WWW_DIR = os.path.join(BASE_DIR, "www")
ROOT = WWW_DIR if os.path.isdir(WWW_DIR) else BASE_DIR


class StandaloneHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".ttf": "font/ttf",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".wasm": "application/wasm",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".wav": "audio/wav",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    httpd = None
    bound_port = PORT
    for p in range(PORT, PORT + 20):
        try:
            httpd = ReusableTCPServer(("127.0.0.1", p), StandaloneHandler)
            bound_port = p
            break
        except OSError:
            continue
    if httpd is None:
        raise RuntimeError(f"Unable to bind any port in range {PORT}-{PORT + 19}")
    with httpd:
        url = f"http://localhost:{bound_port}"
        print(f"我在修仙界开小卖铺 standalone server running at {url} (root: {ROOT})", flush=True)
        if OPEN_BROWSER:
            threading.Timer(0.4, lambda: webbrowser.open(url)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.", flush=True)

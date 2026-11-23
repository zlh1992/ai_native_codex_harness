"""OpenAI-compatible model fixture for the disposable four-mode Chrome acceptance only."""
import contextlib
import http.server
import json
import os
from pathlib import Path
import secrets
import threading
import urllib.error
import urllib.request

MODEL = 'MiniMax-M3'
DISPLAY_MODEL = MODEL + '（云端代测）'
UPSTREAM = 'https://api.minimaxi.com/v1/chat/completions'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


@contextlib.contextmanager
def minimax_fixture(allowed_questions):
    key = os.environ.get('MINIMAX_API_KEY') or (Path.home()/'.config/panelize-local/minimax.key').read_text().strip()
    if not key:
        raise ValueError('MiniMax test key is missing')
    prefix = '/' + secrets.token_urlsafe(30) + '/v1'
    counts = {'requests': 0, 'streams': 0}
    upstream = urllib.request.build_opener(NoRedirect)

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, status, body):
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def do_GET(self):
            if self.path != prefix+'/models':
                return self.reply(404,{})
            self.reply(200, {'data':[{'id':DISPLAY_MODEL}]})

        def do_POST(self):
            if self.path != prefix+'/chat/completions':
                return self.reply(404,{})
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 2_000_000:
                return self.reply(413,{})
            data = json.loads(self.rfile.read(length))
            users = [m.get('content') for m in data.get('messages',[]) if m.get('role') == 'user']
            def content_text(content):
                if isinstance(content, str):
                    return content
                return ''.join(part.get('text','') for part in content if part.get('type')=='text')
            if (data.get('model') != DISPLAY_MODEL or not data.get('stream') or not users
                    or not all(content_text(msg).strip() in allowed_questions for msg in users)):
                return self.reply(403,{'error':'synthetic fixture only'})
            data['model'] = MODEL
            counts['requests'] += 1
            request = urllib.request.Request(UPSTREAM, data=json.dumps(data).encode(),
                headers={'Authorization':'Bearer '+key,'Content-Type':'application/json','Accept':'text/event-stream'})
            stream_started = False
            try:
                with upstream.open(request,timeout=90) as response:
                    if response.headers.get_content_type() != 'text/event-stream':
                        return self.reply(502,{'error':'no provider stream'})
                    self.send_response(200)
                    self.send_header('Content-Type','text/event-stream')
                    self.end_headers()
                    stream_started = True
                    for line in response:
                        self.wfile.write(line)
                        self.wfile.flush()
                    counts['streams'] += 1
            except urllib.error.HTTPError as exc:
                self.reply(exc.code,{'error':'provider rejected fixture'})
            except (BrokenPipeError, ConnectionResetError):
                return
            except (urllib.error.URLError, TimeoutError):
                if not stream_started:
                    self.reply(502,{'error':'provider connection unavailable'})

    with http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'+prefix, counts
        finally:
            server.shutdown()
            thread.join()

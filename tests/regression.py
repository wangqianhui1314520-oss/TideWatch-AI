from pathlib import Path
import socket,subprocess,sys,os,time,urllib.request
root=Path(__file__).resolve().parents[1]
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=str(sock.getsockname()[1])
url='http://127.0.0.1:'+port
server=subprocess.Popen([str(root/'runtime/python.exe'),'-X','utf8','-s','-B','server.py'],cwd=root,env=dict(os.environ,SENTINEL_PORT=port))
try:
    for _ in range(75):
        try:
            urllib.request.build_opener(urllib.request.ProxyHandler({})).open(url+'/api/status',timeout=2).close()
            break
        except OSError:time.sleep(.25)
    subprocess.run([sys.executable,'-X','utf8','-B','-u','tests/t01_ui.py'],cwd=root,env=dict(os.environ,TEST_URL=url),check=True,timeout=170)
finally:
    server.terminate()
    server.wait(timeout=10)

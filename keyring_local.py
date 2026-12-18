"""A user-specific Windows generic credential, never included in TideWatch files."""
import ctypes as ct
from ctypes import wintypes as w
import os
import re

TARGET = "TideWatch/DeepSeek"
class Credential(ct.Structure):
    _fields_ = [
        ("Flags", w.DWORD), ("Type", w.DWORD), ("TargetName", w.LPWSTR),
        ("Comment", w.LPWSTR), ("LastWritten", w.FILETIME), ("CredentialBlobSize", w.DWORD),
        ("CredentialBlob", ct.c_void_p), ("Persist", w.DWORD), ("AttributeCount", w.DWORD),
        ("Attributes", ct.c_void_p), ("TargetAlias", w.LPWSTR), ("UserName", w.LPWSTR),
    ]

def valid(value):
    return bool(re.fullmatch(r"sk-[a-zA-Z0-9_-]{16,196}", value))

def access():
    adv = ct.WinDLL("Advapi32.dll", use_last_error=True)
    ptr = ct.POINTER(Credential)
    adv.CredReadW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, ct.POINTER(ptr)]
    adv.CredReadW.restype = w.BOOL
    adv.CredFree.argtypes = [ct.c_void_p]
    adv.CredFree.restype = None
    adv.CredWriteW.argtypes = [ptr, w.DWORD]
    adv.CredWriteW.restype = w.BOOL
    adv.CredDeleteW.argtypes = [w.LPCWSTR,w.DWORD,w.DWORD]
    return adv

def read():
    if os.environ.get("TIDE_OFFLINE") == "1":
        return ""
    env = os.getenv("DEEPSEEK_API_KEY","").strip()
    if valid(env):
        return env
    if os.name != "nt":
        return ""
    adv = access()
    p = ct.POINTER(Credential)()
    if not adv.CredReadW(TARGET,1,0,ct.byref(p)):
        return ""
    try:
        entry=p.contents
        value=ct.string_at(entry.CredentialBlob,entry.CredentialBlobSize).decode("utf-16le",errors="ignore")
        return value if valid(value) else ""
    finally:
        adv.CredFree(p)

def write(value):
    if not valid(value):
        raise ValueError("请输入完整的 DeepSeek API Key。")
    data=value.encode("utf-16le")
    buf=ct.create_string_buffer(data)
    entry=Credential(Type=1,TargetName=TARGET,UserName="TideWatch",Persist=2,
                     CredentialBlobSize=len(data),CredentialBlob=ct.cast(buf,ct.c_void_p))
    try:
        if not access().CredWriteW(ct.byref(entry),0):
            raise ct.WinError(ct.get_last_error())
    finally:
        ct.memset(buf,0,len(buf))

if __name__=="__main__":
    import getpass,sys
    if "--delete" in sys.argv:
        if not access().CredDeleteW(TARGET,1,0) and ct.get_last_error()!=1168:
            raise SystemExit("未删除，请检查凭据管理器。")
        print("已移除当前账户的潮汐助手凭据。")
    else:
        if not sys.stdin.isatty():
            raise SystemExit("请使用交互式终端配置凭据。")
        value=getpass.getpass("DeepSeek API Key (hidden): ").strip()
        if not valid(value):
            raise SystemExit("密钥格式不正确，未保存。")
        write(value)
        print("已保存到当前用户的 Windows 凭据管理器。刷新工作台生效。")

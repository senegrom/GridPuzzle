"""Run a program and report the most memory it held: peak.py PROGRAM ARGUMENTS"""

import ctypes
import subprocess
import sys
import time
from ctypes import wintypes as w


class M(ctypes.Structure):
    _fields_ = [("cb", w.DWORD), ("PageFaultCount", w.DWORD)] + [
        (n, ctypes.c_size_t)
        for n in (
            "PeakWorkingSetSize",
            "WorkingSetSize",
            "a",
            "b",
            "c",
            "d",
            "PagefileUsage",
            "PeakPagefileUsage",
        )
    ]


t = time.time()
p = subprocess.Popen(
    sys.argv[1:], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace"
)
out = p.communicate()[0].strip().splitlines()
m = M()
m.cb = ctypes.sizeof(m)
f = ctypes.WinDLL("psapi").GetProcessMemoryInfo
f.argtypes = [w.HANDLE, ctypes.c_void_p, w.DWORD]
f(int(p._handle), ctypes.byref(m), m.cb)
print(
    f"peak {m.PeakPagefileUsage >> 20} MB, {time.time() - t:.1f} s, exit {p.returncode}:",
    (out or [""])[-1][-150:],
)

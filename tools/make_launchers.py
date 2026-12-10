"""生成 launcher/ 下的 Windows 启动脚本（VBScript）。

VBScript 要读中文，文件必须是带 BOM 的 UTF-16；所以脚本内容写在这里，运行本文件生成：
    python tools/make_launchers.py
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "launcher")

COMMON = r'''
Dim sh, fso, root, url
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
url = "http://127.0.0.1:8765/"

' 本地服务的健康检查结果；连不上返回空字符串
Function Health()
  On Error Resume Next
  Dim http
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1500, 1500
  http.open "GET", url & "api/health", False
  http.send
  Health = ""
  If Err.Number = 0 Then
    If http.status = 200 Then
      If InStr(http.responseText, "workbench-server") > 0 Then Health = http.responseText
    End If
  End If
  Err.Clear
End Function

Function ServerUp()
  ServerUp = (Health() <> "")
End Function
'''

START = COMMON + r'''
' 启动工作台：本地服务没开就在后台开（不弹黑窗口，输出写到 workspaces\.runtime\server.log），再打开工作台窗口。
' 这样启动的服务随窗口开关：窗口都关了、任务也跑完后自动停止（WORKBENCH_EXIT_WITH_APP=1，见 app_lifecycle.py）。
' 带 /server 参数时只启动服务、不开窗口，服务一直运行（开机自启用）。
Dim serverOnly, i, logPath, lifecycle, resultPath, detail
serverOnly = False
For i = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(i)) = "/server" Then serverOnly = True
Next

Function ReadUtf8(path)
  On Error Resume Next
  Dim stream
  ReadUtf8 = ""
  Set stream = CreateObject("ADODB.Stream")
  stream.Type = 2
  stream.Charset = "utf-8"
  stream.Open
  stream.LoadFromFile path
  ReadUtf8 = Left(Trim(stream.ReadText()), 800)
  stream.Close
  Err.Clear
End Function

If Not ServerUp() Then
  logPath = root & "\workspaces\.runtime\server.log"
  If Not fso.FolderExists(root & "\workspaces\.runtime") Then logPath = root & "\server.log"
  lifecycle = ""
  If Not serverOnly Then lifecycle = "set ""WORKBENCH_EXIT_WITH_APP=1"" && "
  resultPath = fso.BuildPath(sh.ExpandEnvironmentStrings("%TEMP%"), fso.GetTempName())
  sh.Run "cmd /c cd /d """ & root & """ && set ""WORKBENCH_STARTUP_RESULT=" & resultPath & """ && " & lifecycle & "call tools\start_server.bat > """ & logPath & """ 2>&1", 0, False
  For i = 1 To 60
    WScript.Sleep 500
    If ServerUp() Or fso.FileExists(resultPath) Then Exit For
  Next
  If fso.FileExists(resultPath) Then fso.DeleteFile resultPath
  If Not ServerUp() Then
    detail = ReadUtf8(logPath)
    If detail <> "" Then detail = detail & vbCrLf & vbCrLf
    MsgBox "工作台服务没有启动成功。" & vbCrLf & vbCrLf & detail & _
      "完整日志：" & vbCrLf & logPath, vbExclamation, "工作台"
    WScript.Quit 1
  End If
End If

If serverOnly Then WScript.Quit 0

' 优先打开已安装的「工作台」应用（Edge 安装时在开始菜单建的快捷方式），没有就用 Edge 应用模式，再没有就用默认浏览器
Dim appLink, lnk, edge
appLink = sh.ExpandEnvironmentStrings("%APPDATA%") & "\Microsoft\Windows\Start Menu\Programs\工作台.lnk"
If fso.FileExists(appLink) Then
  Set lnk = sh.CreateShortcut(appLink)
  If InStr(LCase(lnk.Arguments), "--app-id=") > 0 And fso.FileExists(lnk.TargetPath) Then
    sh.Run """" & lnk.TargetPath & """ " & lnk.Arguments, 1, False
    WScript.Quit 0
  End If
End If
edge = ""
If fso.FileExists(sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe") Then
  edge = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists(sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe") Then
  edge = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe"
End If
If edge <> "" Then
  sh.Run """" & edge & """ --app=" & url, 1, False
Else
  sh.Run url, 1, False
End If
'''

STOP = COMMON + r'''
' 停止工作台服务：先看有没有正在执行的后台任务，确认后结束占用 8765 端口的 Python 进程。
Dim h, n, p, q, msg
h = Health()
If h = "" Then
  MsgBox "工作台服务没有在运行。", vbInformation, "工作台"
  WScript.Quit 0
End If

n = -1
p = InStr(h, """activeJobs"":")
If p > 0 Then
  q = Trim(Mid(h, p + 13, 6))
  n = 0
  Do While Len(q) > 0
    If Not IsNumeric(Left(q, 1)) Then Exit Do
    n = n * 10 + CInt(Left(q, 1))
    q = Mid(q, 2)
  Loop
End If

If n > 0 Then
  msg = "现在有 " & n & " 个后台任务正在执行或排队，停止服务会打断它们（重启后需要手动重试）。" & vbCrLf & vbCrLf & "仍要停止吗？"
ElseIf n = 0 Then
  msg = "现在没有正在执行的后台任务。" & vbCrLf & vbCrLf & "停止工作台服务吗？下次打开工作台会自动启动。"
Else
  msg = "停止工作台服务吗？如果有任务正在执行，会被打断。"
End If
If MsgBox(msg, vbYesNo + vbQuestion + vbDefaultButton2, "停止工作台服务") <> vbYes Then WScript.Quit 0

sh.Run "powershell -NoProfile -WindowStyle Hidden -Command ""Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; if ($proc -and $proc.ProcessName -like 'python*') { Stop-Process -Id $proc.Id -Force } }""", 0, True

Dim i
For i = 1 To 20
  If Not ServerUp() Then Exit For
  WScript.Sleep 300
Next
If ServerUp() Then
  MsgBox "没能停止工作台服务，请关闭它的黑色命令行窗口，或在任务管理器里结束 python 进程。", vbExclamation, "工作台"
Else
  MsgBox "工作台服务已停止。", vbInformation, "工作台"
End If
'''

DESKTOP = COMMON + r'''
' 在桌面建「工作台」快捷方式：双击会先启动本地服务，再打开工作台窗口。
Dim desktop, lnk
desktop = sh.SpecialFolders("Desktop")
Set lnk = sh.CreateShortcut(desktop & "\工作台.lnk")
lnk.TargetPath = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
lnk.Arguments = """" & root & "\launcher\启动工作台.vbs"""
lnk.WorkingDirectory = root
lnk.IconLocation = root & "\icons\app.ico,0"
lnk.Description = "启动工作台本地服务并打开工作台窗口"
lnk.Save
MsgBox "已在桌面创建「工作台」快捷方式。双击它会先启动本地服务，再打开工作台窗口。", vbInformation, "工作台"
'''

AUTOSTART = COMMON + r'''
' 开机自动在后台启动工作台服务（不开窗口）。再运行一次可以取消。
Dim startup, path, lnk
startup = sh.SpecialFolders("Startup")
path = startup & "\工作台服务.lnk"
If fso.FileExists(path) Then
  If MsgBox("已经设置了开机自动启动工作台服务。" & vbCrLf & vbCrLf & "要取消吗？", vbYesNo + vbQuestion, "工作台") = vbYes Then
    fso.DeleteFile path
    MsgBox "已取消开机自动启动。", vbInformation, "工作台"
  End If
  WScript.Quit 0
End If
If MsgBox("开机后自动在后台启动工作台服务（不弹窗口）。" & vbCrLf & _
    "这样点任务栏上固定的「工作台」图标就能直接用，不用先双击桌面快捷方式。" & vbCrLf & vbCrLf & _
    "注意：开机自启的服务一直运行，关掉工作台窗口也不会停。" & vbCrLf & vbCrLf & _
    "要开启吗？以后再运行一次这个文件可以取消。", vbYesNo + vbQuestion, "工作台") <> vbYes Then WScript.Quit 0
Set lnk = sh.CreateShortcut(path)
lnk.TargetPath = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
lnk.Arguments = """" & root & "\launcher\启动工作台.vbs"" /server"
lnk.WorkingDirectory = root
lnk.IconLocation = root & "\icons\app.ico,0"
lnk.Description = "开机在后台启动工作台本地服务"
lnk.Save
MsgBox "已开启：下次开机会自动在后台启动工作台服务。", vbInformation, "工作台"
'''

FILES = {
    "启动工作台.vbs": START,
    "停止工作台服务.vbs": STOP,
    "创建桌面快捷方式.vbs": DESKTOP,
    "开机自动启动服务.vbs": AUTOSTART,
}


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, body in FILES.items():
        text = "Option Explicit\r\n" + body.strip("\n").replace("\r\n", "\n").replace("\n", "\r\n") + "\r\n"
        with open(os.path.join(OUT, name), "w", encoding="utf-16", newline="") as fh:  # utf-16 自带 BOM
            fh.write(text)
    print("ok", ", ".join(FILES))


if __name__ == "__main__":
    main()

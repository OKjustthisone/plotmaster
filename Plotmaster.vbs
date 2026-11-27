' Plotmaster launcher
' Starts the local Plotmaster server if needed, then opens a standalone
' Chrome/Edge app window at a stable http://127.0.0.1 origin.
'
' The stable origin matters: Chromium does not remember File System Access
' permissions for file:// pages, so opening index.html directly always asks
' for folder access again. http://127.0.0.1 lets the user choose
' "Allow on every visit" once.
Option Explicit

Const APP_PORT = 51888
Const APP_URL = "http://127.0.0.1:51888/"
Const HEALTH_URL = "http://127.0.0.1:51888/__plotmaster_health"

Dim fso, shell, baseDir, serverPath, indexPath
Dim nodePath, browser, chromeArgs, i, started, attempt

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
serverPath = fso.BuildPath(baseDir, "server.js")
indexPath = fso.BuildPath(baseDir, "index.html")

If Not fso.FileExists(indexPath) Then
  MsgBox "index.html was not found next to this launcher.", vbExclamation, "Plotmaster"
  WScript.Quit 1
End If

If Not fso.FileExists(serverPath) Then
  MsgBox "server.js was not found next to this launcher." & vbCrLf & vbCrLf & _
         "Restore server.js, or open index.html manually.", vbExclamation, "Plotmaster"
  WScript.Quit 1
End If

' Reuse an already-running Plotmaster server. Otherwise start one hidden.
If Not ServerIsReady() Then
  nodePath = FindNode()
  If nodePath = "" Then
    MsgBox "Node.js was not found." & vbCrLf & vbCrLf & _
           "Plotmaster uses a small local server so Chrome can remember folder access." & vbCrLf & _
           "Install Node.js from https://nodejs.org/ and try again.", vbExclamation, "Plotmaster"
    WScript.Quit 1
  End If

  shell.CurrentDirectory = baseDir
  shell.Run """" & nodePath & """ """ & serverPath & """", 0, False

  started = False
  For attempt = 1 To 40
    WScript.Sleep 250
    If ServerIsReady() Then
      started = True
      Exit For
    End If
  Next

  If Not started Then
    MsgBox "Plotmaster could not start its local server on port " & APP_PORT & "." & vbCrLf & vbCrLf & _
           "Another program may be using this port. Close it and try again." & vbCrLf & _
           "You can also run ""node server.js"" in this folder to see the error.", vbExclamation, "Plotmaster"
    WScript.Quit 1
  End If
End If

' Prefer Chrome, then fall back to Edge (both support --app).
browser = ""
Dim candidates
candidates = Array( _
  shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Microsoft\Edge\Application\msedge.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe" _
)

For i = 0 To UBound(candidates)
  If fso.FileExists(candidates(i)) Then
    browser = candidates(i)
    Exit For
  End If
Next

If browser = "" Then
  MsgBox "Google Chrome or Microsoft Edge was not found." & vbCrLf & _
         "Install Chrome, or open " & APP_URL & " manually.", vbExclamation, "Plotmaster"
  WScript.Quit 1
End If

chromeArgs = "--app=""" & APP_URL & """ --window-size=1600,1000"
shell.Run """" & browser & """ " & chromeArgs, 1, False

' ---------------------------------------------------------------------------

Function ServerIsReady()
  Dim request
  ServerIsReady = False
  On Error Resume Next
  Set request = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  If Err.Number <> 0 Then
    Err.Clear
    On Error GoTo 0
    Exit Function
  End If
  request.setTimeouts 500, 500, 1000, 1000
  request.Open "GET", HEALTH_URL, False
  request.Send
  If Err.Number = 0 Then
    If request.Status = 200 Then
      If InStr(1, request.responseText, "plotmaster-ok", vbTextCompare) > 0 Then
        ServerIsReady = True
      End If
    End If
  End If
  Err.Clear
  On Error GoTo 0
End Function

Function FindNode()
  Dim paths, i, candidate, pathValue, parts

  paths = Array( _
    shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\nodejs\node.exe", _
    shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\nodejs\node.exe", _
    shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Volta\bin\node.exe", _
    shell.ExpandEnvironmentStrings("%NVM_SYMLINK%") & "\node.exe", _
    shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\scoop\apps\nodejs\current\node.exe" _
  )
  For i = 0 To UBound(paths)
    If fso.FileExists(paths(i)) Then
      FindNode = paths(i)
      Exit Function
    End If
  Next

  pathValue = shell.ExpandEnvironmentStrings("%PATH%")
  parts = Split(pathValue, ";")
  For i = 0 To UBound(parts)
    candidate = Trim(parts(i))
    If Len(candidate) > 1 Then
      If Left(candidate, 1) = """" And Right(candidate, 1) = """" Then
        candidate = Mid(candidate, 2, Len(candidate) - 2)
      End If
      candidate = fso.BuildPath(candidate, "node.exe")
      If fso.FileExists(candidate) Then
        FindNode = candidate
        Exit Function
      End If
    End If
  Next

  FindNode = ""
End Function

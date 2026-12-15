using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using Microsoft.Win32;

namespace LiveCaptionsBridge
{
    internal static class NativeMethods
    {
        public const int GWL_EXSTYLE = -20;
        public const long WS_EX_TOOLWINDOW = 0x00000080L;
        public const long WS_EX_APPWINDOW = 0x00040000L;
        public const long WS_EX_LAYERED = 0x00080000L;
        public const long WS_EX_NOACTIVATE = 0x08000000L;

        public const uint LWA_ALPHA = 0x02;

        public const int SW_HIDE = 0;
        public const int SW_SHOWNORMAL = 1;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_MINIMIZE = 6;
        public const int SW_RESTORE = 9;

        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_FRAMECHANGED = 0x0020;
        public const uint SWP_SHOWWINDOW = 0x0040;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint crKey, byte bAlpha, uint dwFlags);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
        public static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
        public static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongW", SetLastError = true)]
        public static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongW", SetLastError = true)]
        public static extern int SetWindowLong32(IntPtr hWnd, int nIndex, int dwNewLong);

        public static long GetWindowLongPtrCompat(IntPtr hWnd, int nIndex)
        {
            if (IntPtr.Size == 8)
            {
                return GetWindowLongPtr64(hWnd, nIndex).ToInt64();
            }
            return (long)GetWindowLong32(hWnd, nIndex);
        }

        public static void SetWindowLongPtrCompat(IntPtr hWnd, int nIndex, long dwNewLong)
        {
            if (IntPtr.Size == 8)
            {
                SetWindowLongPtr64(hWnd, nIndex, new IntPtr(dwNewLong));
            }
            else
            {
                SetWindowLong32(hWnd, nIndex, (int)dwNewLong);
            }
        }
    }

    internal sealed class Program
    {
        private static readonly object OutputLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        private static volatile bool _running = true;
        private static volatile bool _hideRequested = false;
        private static volatile bool _closeOnExit = false;
        private static volatile bool _needsLanguagePack = false;
        private static IntPtr _hwnd = IntPtr.Zero;
        private static Process _liveCaptionsProcess = null;
        private static bool _launchedByBridge = false;
        private static string _lastRecognitionLang = string.Empty;
        private static string _targetSourceLang = string.Empty;
        private static bool _hasSavedRect = false;
        private static NativeMethods.RECT _savedRect = new NativeMethods.RECT();

        private static readonly HashSet<string> ChromeStrings = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Live captions",
            "实时字幕",
            "Settings",
            "设置",
            "Close",
            "关闭",
            "Minimize",
            "最小化",
            "Ready to caption",
            "准备就绪，可以生成字幕"
        };

        private static void Main(string[] args)
        {
            Encoding utf8NoBom = new UTF8Encoding(false);
            Console.InputEncoding = utf8NoBom;
            Console.OutputEncoding = utf8NoBom;

            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                if (string.Equals(arg, "--hide", StringComparison.OrdinalIgnoreCase))
                {
                    _hideRequested = true;
                }
                else if (string.Equals(arg, "--close-on-exit", StringComparison.OrdinalIgnoreCase))
                {
                    _closeOnExit = true;
                }
                else if (string.Equals(arg, "--lang", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    _targetSourceLang = args[++i].Trim();
                }
            }

            EmitStatus("starting", "正在启动 Windows 11 实时字幕引擎...");

            Thread stdinThread = new Thread(StdinLoop);
            stdinThread.IsBackground = true;
            stdinThread.Start();

            try
            {
                if (!AttachOrLaunchLiveCaptions())
                {
                    EmitStatus("error", "未检测到 Windows 11 LiveCaptions.exe 或无法找到字幕窗口（需 Windows 11 22H2 及以上版本）");
                    return;
                }

                RunCaptionLoop();
            }
            catch (Exception ex)
            {
                EmitStatus("error", string.Format("UIA 桥接异常: {0}", ex.Message));
            }
            finally
            {
                CleanupOnExit();
                EmitStatus("stopped", "实时字幕监听已停止");
            }
        }

        private static bool ApplyCaptionLanguageSetting(string langTag)
        {
            if (string.IsNullOrEmpty(langTag)) return false;
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\LiveCaptions\UI"))
                {
                    if (key == null) return false;
                    object curObj = key.GetValue("CaptionLanguage");
                    string cur = curObj != null ? Convert.ToString(curObj) : string.Empty;
                    if (!string.Equals(cur, langTag, StringComparison.OrdinalIgnoreCase))
                    {
                        key.SetValue("CaptionLanguage", langTag, RegistryValueKind.String);
                        return true;
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static bool AttachOrLaunchLiveCaptions()
        {
            bool langChanged = ApplyCaptionLanguageSetting(_targetSourceLang);
            Process[] existing = Process.GetProcessesByName("LiveCaptions");
            if (existing != null && existing.Length > 0 && langChanged)
            {
                for (int i = 0; i < existing.Length; i++)
                {
                    try
                    {
                        if (!existing[i].HasExited)
                        {
                            existing[i].Kill();
                            existing[i].WaitForExit(1500);
                        }
                    }
                    catch
                    {
                    }
                }
                existing = new Process[0];
            }

            if (existing != null && existing.Length > 0)
            {
                _liveCaptionsProcess = existing[0];
                _launchedByBridge = false;
            }
            else
            {
                string exePath = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    "LiveCaptions.exe"
                );
                if (!File.Exists(exePath))
                {
                    return false;
                }

                ProcessStartInfo psi = new ProcessStartInfo(exePath);
                psi.UseShellExecute = true;
                _liveCaptionsProcess = Process.Start(psi);
                _launchedByBridge = true;
            }

            DateTime deadline = DateTime.UtcNow.AddSeconds(10);
            while (_running && DateTime.UtcNow < deadline)
            {
                IntPtr found = NativeMethods.FindWindow("LiveCaptionsDesktopWindow", null);
                if (found != IntPtr.Zero && NativeMethods.IsWindow(found))
                {
                    _hwnd = found;
                    break;
                }
                Thread.Sleep(150);
            }

            return _hwnd != IntPtr.Zero && NativeMethods.IsWindow(_hwnd);
        }

        private static void RunCaptionLoop()
        {
            AutomationElement root = null;
            string lastText = string.Empty;
            bool wasHidden = false;
            DateTime attachTime = DateTime.UtcNow;
            DateTime lastSetupCheck = DateTime.MinValue;
            DateTime lastWindowRefresh = DateTime.UtcNow;
            bool reportedListening = false;
            bool uiReadyToHide = false;

            while (_running)
            {
                if (_hwnd == IntPtr.Zero || !NativeMethods.IsWindow(_hwnd))
                {
                    // Try re-find in case window recreated
                    IntPtr refound = NativeMethods.FindWindow("LiveCaptionsDesktopWindow", null);
                    if (refound != IntPtr.Zero && NativeMethods.IsWindow(refound))
                    {
                        _hwnd = refound;
                        root = null;
                        attachTime = DateTime.UtcNow;
                        uiReadyToHide = false;
                        wasHidden = false;
                    }
                    else
                    {
                        if (_liveCaptionsProcess != null && _liveCaptionsProcess.HasExited)
                        {
                            EmitStatus("error", "系统 LiveCaptions 进程已退出");
                            break;
                        }
                        Thread.Sleep(250);
                        continue;
                    }
                }

                if ((DateTime.UtcNow - lastWindowRefresh).TotalMilliseconds >= 2000)
                {
                    lastWindowRefresh = DateTime.UtcNow;
                    IntPtr currentHwnd = NativeMethods.FindWindow("LiveCaptionsDesktopWindow", null);
                    if (currentHwnd != IntPtr.Zero && currentHwnd != _hwnd && NativeMethods.IsWindow(currentHwnd))
                    {
                        _hwnd = currentHwnd;
                        root = null;
                        wasHidden = false;
                    }
                }

                if (root == null)
                {
                    try
                    {
                        root = AutomationElement.FromHandle(_hwnd);
                    }
                    catch
                    {
                        root = null;
                    }
                }

                if (root != null && !uiReadyToHide)
                {
                    if (HasCaptionContainer(root) || (DateTime.UtcNow - attachTime).TotalMilliseconds >= 1200)
                    {
                        uiReadyToHide = true;
                    }
                }

                if (root != null && (DateTime.UtcNow - lastSetupCheck).TotalMilliseconds >= 1000)
                {
                    lastSetupCheck = DateTime.UtcNow;
                    bool needsPack = DetectNeedsLanguagePack(root);
                    if (needsPack != _needsLanguagePack)
                    {
                        _needsLanguagePack = needsPack;
                        if (needsPack)
                        {
                            reportedListening = false;
                            ShowNativeWindow(_hwnd);
                            wasHidden = false;
                            EmitStatus("needs_language_pack", "系统 LiveCaptions 尚未下载语音包，请在弹出的系统窗口中点击“下载”后即可自动识别");
                        }
                        else
                        {
                            EmitStatus("listening", "语音识别监听中");
                            reportedListening = true;
                        }
                    }
                    else if (!needsPack && !reportedListening)
                    {
                        EmitStatus("listening", "语音识别监听中");
                        reportedListening = true;
                    }
                }

                if (!_needsLanguagePack && uiReadyToHide)
                {
                    if (_hideRequested)
                    {
                        if (!wasHidden || IsWindowOnScreen(_hwnd))
                        {
                            HideNativeWindow(_hwnd);
                            wasHidden = true;
                        }
                    }
                    else if (wasHidden)
                    {
                        ShowNativeWindow(_hwnd);
                        wasHidden = false;
                    }
                }

                if (root != null && !_needsLanguagePack)
                {
                    string currentText = ReadCaptionText(root);
                    if (string.IsNullOrEmpty(currentText))
                    {
                        // Refresh root if tree went stale or empty
                        try
                        {
                            IntPtr checkHwnd = NativeMethods.FindWindow("LiveCaptionsDesktopWindow", null);
                            if (checkHwnd != IntPtr.Zero && NativeMethods.IsWindow(checkHwnd))
                            {
                                _hwnd = checkHwnd;
                                root = AutomationElement.FromHandle(_hwnd);
                            }
                        }
                        catch
                        {
                        }
                    }
                    if (currentText != null)
                    {
                        string normalized = currentText.Trim();
                        if (!string.Equals(normalized, lastText, StringComparison.Ordinal))
                        {
                            lastText = normalized;
                            if (normalized.Length > 0 && !ChromeStrings.Contains(normalized))
                            {
                                bool isBanner;
                                string bannerLang = ExtractReadyBannerLang(normalized, out isBanner);
                                if (isBanner)
                                {
                                    if (!string.IsNullOrEmpty(bannerLang) &&
                                        !string.Equals(bannerLang, _lastRecognitionLang, StringComparison.Ordinal))
                                    {
                                        _lastRecognitionLang = bannerLang;
                                        EmitStatus("listening", string.Format("语音识别监听中（系统识别语言：{0}）", bannerLang), bannerLang);
                                    }
                                }
                                else
                                {
                                    EmitCaption(normalized);
                                }
                            }
                        }
                    }
                }

                Thread.Sleep(120);
            }
        }

        private static string ExtractReadyBannerLang(string text, out bool isBanner)
        {
            isBanner = false;
            if (string.IsNullOrEmpty(text)) return string.Empty;

            const string zhPrefix = "已准备好在";
            const string zhSuffix = "中显示实时字幕";
            if (text.StartsWith(zhPrefix, StringComparison.Ordinal) &&
                text.EndsWith(zhSuffix, StringComparison.Ordinal))
            {
                isBanner = true;
                int start = zhPrefix.Length;
                int len = text.Length - zhPrefix.Length - zhSuffix.Length;
                return len > 0 ? text.Substring(start, len).Trim() : string.Empty;
            }

            const string enPrefix = "Ready to show live captions in";
            if (text.StartsWith(enPrefix, StringComparison.OrdinalIgnoreCase))
            {
                isBanner = true;
                return text.Substring(enPrefix.Length).Trim().TrimEnd('.');
            }

            return string.Empty;
        }

        private static bool DetectNeedsLanguagePack(AutomationElement root)
        {
            try
            {
                Condition btnCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
                AutomationElementCollection buttons = root.FindAll(TreeScope.Descendants, btnCond);
                if (buttons != null)
                {
                    for (int i = 0; i < buttons.Count; i++)
                    {
                        AutomationElement btn = buttons[i];
                        string name = string.Empty;
                        try { name = btn.Current.Name ?? string.Empty; } catch { }
                        if (name.IndexOf("Download", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            name.IndexOf("下载", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            name.IndexOf("Get started", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            return true;
                        }
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static bool HasCaptionContainer(AutomationElement root)
        {
            if (root == null) return false;
            try
            {
                Condition idCond = new PropertyCondition(AutomationElement.AutomationIdProperty, "CaptionsTextBlock");
                if (root.FindFirst(TreeScope.Descendants, idCond) != null) return true;
                Condition svCond = new PropertyCondition(AutomationElement.AutomationIdProperty, "CaptionsScrollViewer");
                if (root.FindFirst(TreeScope.Descendants, svCond) != null) return true;
            }
            catch
            {
            }
            return false;
        }

        private static string ReadCaptionText(AutomationElement root)
        {
            if (root == null) return null;

            try
            {
                Condition idCond = new PropertyCondition(AutomationElement.AutomationIdProperty, "CaptionsTextBlock");
                AutomationElement direct = root.FindFirst(TreeScope.Descendants, idCond);
                if (direct != null)
                {
                    string directText = ExtractElementText(direct);
                    if (!string.IsNullOrWhiteSpace(directText))
                    {
                        return directText;
                    }
                }
            }
            catch
            {
            }

            try
            {
                Condition svCond = new PropertyCondition(AutomationElement.AutomationIdProperty, "CaptionsScrollViewer");
                AutomationElement sv = root.FindFirst(TreeScope.Descendants, svCond);
                if (sv != null)
                {
                    string svText = ExtractElementText(sv);
                    if (!string.IsNullOrWhiteSpace(svText))
                    {
                        return svText;
                    }
                }
            }
            catch
            {
            }

            try
            {
                Condition textCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text);
                AutomationElementCollection items = root.FindAll(TreeScope.Descendants, textCond);
                string bestText = string.Empty;
                if (items != null)
                {
                    for (int i = 0; i < items.Count; i++)
                    {
                        string t = ExtractElementText(items[i]);
                        if (string.IsNullOrWhiteSpace(t)) continue;
                        string trimmed = t.Trim();
                        if (ChromeStrings.Contains(trimmed)) continue;
                        if (trimmed.Length > bestText.Length)
                        {
                            bestText = trimmed;
                        }
                    }
                }
                if (bestText.Length > 0)
                {
                    return bestText;
                }
            }
            catch
            {
            }

            return null;
        }

        private static string ExtractElementText(AutomationElement el)
        {
            if (el == null) return null;
            string name = el.Current.Name;
            if (!string.IsNullOrEmpty(name))
            {
                return name;
            }
            object patternObj;
            if (el.TryGetCurrentPattern(TextPattern.Pattern, out patternObj))
            {
                TextPattern tp = patternObj as TextPattern;
                if (tp != null && tp.DocumentRange != null)
                {
                    return tp.DocumentRange.GetText(-1);
                }
            }
            return string.Empty;
        }

        private static bool IsWindowOnScreen(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd)) return false;
            if (NativeMethods.IsIconic(hwnd)) return true;
            NativeMethods.RECT r;
            if (!NativeMethods.GetWindowRect(hwnd, out r)) return false;
            return r.Left > -10000 && r.Top > -10000;
        }

        private static void HideNativeWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd)) return;
            try
            {
                NativeMethods.RECT rect;
                if (!NativeMethods.IsIconic(hwnd) && NativeMethods.GetWindowRect(hwnd, out rect))
                {
                    if (rect.Left > -10000 && rect.Top > -10000)
                    {
                        _savedRect = rect;
                        _hasSavedRect = true;
                    }
                }

                long exStyle = NativeMethods.GetWindowLongPtrCompat(hwnd, NativeMethods.GWL_EXSTYLE);
                exStyle = (exStyle | NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_LAYERED) & ~NativeMethods.WS_EX_APPWINDOW;
                NativeMethods.SetWindowLongPtrCompat(hwnd, NativeMethods.GWL_EXSTYLE, exStyle);
                NativeMethods.SetLayeredWindowAttributes(hwnd, 0, 0, NativeMethods.LWA_ALPHA);

                if (NativeMethods.IsIconic(hwnd))
                {
                    NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOWNOACTIVATE);
                }

                NativeMethods.SetWindowPos(
                    hwnd,
                    IntPtr.Zero,
                    -32000,
                    -32000,
                    0,
                    0,
                    NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_FRAMECHANGED
                );
            }
            catch
            {
            }
        }

        private static void ShowNativeWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd)) return;
            try
            {
                long exStyle = NativeMethods.GetWindowLongPtrCompat(hwnd, NativeMethods.GWL_EXSTYLE);
                exStyle = (exStyle & ~NativeMethods.WS_EX_TOOLWINDOW & ~NativeMethods.WS_EX_NOACTIVATE) | NativeMethods.WS_EX_APPWINDOW | NativeMethods.WS_EX_LAYERED;
                NativeMethods.SetWindowLongPtrCompat(hwnd, NativeMethods.GWL_EXSTYLE, exStyle);
                NativeMethods.SetLayeredWindowAttributes(hwnd, 0, 255, NativeMethods.LWA_ALPHA);

                int restoreX = _hasSavedRect ? _savedRect.Left : 160;
                int restoreY = _hasSavedRect ? _savedRect.Top : 120;
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                NativeMethods.SetWindowPos(
                    hwnd,
                    IntPtr.Zero,
                    restoreX,
                    restoreY,
                    0,
                    0,
                    NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOZORDER | NativeMethods.SWP_SHOWWINDOW | NativeMethods.SWP_FRAMECHANGED
                );
                NativeMethods.SetForegroundWindow(hwnd);
            }
            catch
            {
            }
        }

        private static void StdinLoop()
        {
            try
            {
                string line;
                while (_running && (line = Console.ReadLine()) != null)
                {
                    line = line.Trim();
                    if (line.Length == 0) continue;

                    Dictionary<string, object> msg = null;
                    try
                    {
                        msg = Json.DeserializeObject(line) as Dictionary<string, object>;
                    }
                    catch
                    {
                        msg = null;
                    }

                    if (msg == null || !msg.ContainsKey("cmd")) continue;
                    string cmd = Convert.ToString(msg["cmd"]);
                    if (string.Equals(cmd, "hide", StringComparison.OrdinalIgnoreCase))
                    {
                        _hideRequested = true;
                        if (_hwnd != IntPtr.Zero && !_needsLanguagePack)
                        {
                            HideNativeWindow(_hwnd);
                        }
                        EmitStatus("command_ok", "已隐藏原生字幕窗口");
                    }
                    else if (string.Equals(cmd, "show", StringComparison.OrdinalIgnoreCase))
                    {
                        _hideRequested = false;
                        if (_hwnd != IntPtr.Zero)
                        {
                            ShowNativeWindow(_hwnd);
                        }
                        EmitStatus("command_ok", "已显示原生字幕窗口");
                    }
                    else if (string.Equals(cmd, "ping", StringComparison.OrdinalIgnoreCase))
                    {
                        EmitStatus("pong", "ok");
                    }
                    else if (string.Equals(cmd, "stop", StringComparison.OrdinalIgnoreCase))
                    {
                        _running = false;
                        break;
                    }
                }
            }
            catch
            {
            }
            finally
            {
                _running = false;
            }
        }

        private static void CleanupOnExit()
        {
            if (_closeOnExit)
            {
                try
                {
                    Process[] procs = Process.GetProcessesByName("LiveCaptions");
                    for (int i = 0; i < procs.Length; i++)
                    {
                        try
                        {
                            if (!procs[i].HasExited)
                            {
                                procs[i].Kill();
                            }
                        }
                        catch
                        {
                        }
                    }
                }
                catch
                {
                }
            }
            else if (_launchedByBridge && _hwnd != IntPtr.Zero && NativeMethods.IsWindow(_hwnd))
            {
                ShowNativeWindow(_hwnd);
            }
        }

        private static long NowEpochMs()
        {
            DateTime epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            return (long)(DateTime.UtcNow - epoch).TotalMilliseconds;
        }

        private static void EmitStatus(string state, string message, string recognitionLang = null)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["type"] = "status";
            payload["state"] = state;
            payload["message"] = message;
            if (!string.IsNullOrEmpty(recognitionLang))
            {
                payload["recognitionLang"] = recognitionLang;
            }
            payload["ts"] = NowEpochMs();
            WriteJsonLine(payload);
        }

        private static void EmitCaption(string text)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["type"] = "caption";
            payload["text"] = text;
            payload["ts"] = NowEpochMs();
            WriteJsonLine(payload);
        }

        private static void WriteJsonLine(object obj)
        {
            string json = Json.Serialize(obj);
            lock (OutputLock)
            {
                Console.WriteLine(json);
                Console.Out.Flush();
            }
        }
    }
}

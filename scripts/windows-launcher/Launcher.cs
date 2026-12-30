// BUCT SmartClass 的 Windows 原生启动器。
//
// 为什么需要它：Chromium 沙箱在进程带有高完整性令牌（UAC 被关闭，或以管理员身份运行）时
// 无法初始化，Electron 会在任何 JavaScript 执行之前就以 0x80000003（STATUS_BREAKPOINT）
// 退出。应用内部不可能自救，唯一有效的规避是在进程启动前加上 --no-sandbox。
// 因此对外可见的 BUCT-SmartClass.exe 是这个几 KB 的启动器，真正的 Electron 主程序
// 改名为 BUCT-SmartClass-Electron.exe 放在同一目录；便携版、安装版快捷方式、资源管理器
// 双击等所有入口都会先经过这里。
//
// 编译方式见 scripts/windows-launcher/prepare.mjs（仅依赖系统自带的 .NET Framework csc.exe，
// 必须保持 C# 5 语法）。Electron 主程序文件名来自构建时生成的 LauncherConfig.cs。
// 同目录存在 .buct-green 标记时，数据写入 userdata\（绿色 ZIP 使用）。安装版与绿色版
// 因此共用同一个已签名启动器，不会出现安装版已签名、绿色版却换成未签名副本的问题。
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

internal static class Program
{
    private const string ElectronExeName = LauncherConfig.ElectronExeName;
    private const string GreenMarkerName = ".buct-green";

    private const int StatusBreakpoint = unchecked((int)0x80000003);
    // 沙箱崩溃发生在 Chromium 初始化阶段（通常 0.5 秒内）；这里留足余量。
    private const int CrashWatchMilliseconds = 8000;
    private const int TokenIntegrityLevel = 25;
    private const int SecurityMandatoryHighRid = 0x3000;
    private const uint TokenQuery = 0x0008;

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetTokenInformation(IntPtr token, int informationClass, IntPtr information, int length, out int returnLength);

    [DllImport("advapi32.dll")]
    private static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);

    [DllImport("advapi32.dll")]
    private static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr window, string text, string caption, uint type);

    [STAThread]
    private static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string electronExe = Path.Combine(root, ElectronExeName);
        if (!File.Exists(electronExe))
        {
            ShowError("找不到程序主文件：\n" + electronExe + "\n\n请重新解压或重新安装完整的发行包。");
            return 2;
        }

        bool hasExplicitDataDir = HasDataDirSwitch(args);
        string dataDir = (!hasExplicitDataDir && File.Exists(Path.Combine(root, GreenMarkerName)))
            ? Path.Combine(root, "userdata")
            : null;
        if (dataDir != null)
        {
            try
            {
                Directory.CreateDirectory(dataDir);
            }
            catch (Exception error)
            {
                ShowError("无法创建绿色版数据目录：\n" + dataDir + "\n\n" + error.Message +
                    "\n\n请把完整发行目录移到当前用户可写的位置后再启动。");
                return 3;
            }
        }
        bool sandboxAlreadyHandled = HasSwitch(args, "--no-sandbox") ||
            Environment.GetEnvironmentVariable("ELECTRON_DISABLE_SANDBOX") != null;
        bool noSandbox = !sandboxAlreadyHandled && IsSandboxIncompatible();

        Process process = StartElectron(electronExe, args, dataDir, noSandbox);
        if (process == null) return 1;

        // 未预先加 --no-sandbox 时，盯着 Chromium 初始化阶段：若沙箱仍导致启动崩溃，则带上
        // 开关重试一次。这样正常 UAC 环境保留沙箱，而任何未被启发式覆盖的环境也能自愈。
        if (!noSandbox && process.WaitForExit(CrashWatchMilliseconds))
        {
            int firstExitCode = process.ExitCode;
            if (firstExitCode != StatusBreakpoint)
            {
                if (firstExitCode != 0)
                {
                    ShowError("程序主文件在启动阶段异常退出。\n\n退出码：" + FormatExitCode(firstExitCode) +
                        "\n\n请确认发行目录完整，并检查安全软件拦截记录。");
                }
                return firstExitCode;
            }

            process = StartElectron(electronExe, args, dataDir, true);
            if (process == null) return firstExitCode;
            if (process.WaitForExit(CrashWatchMilliseconds) && process.ExitCode == StatusBreakpoint)
            {
                string fallbackCmd = Path.Combine(root, "Start-BUCT-SmartClass.cmd");
                string hint = File.Exists(fallbackCmd)
                    ? "请尝试运行同目录下的 Start-BUCT-SmartClass.cmd，或把此信息反馈给开发者。"
                    : "请把此信息反馈给开发者。";
                ShowError("Electron 运行时无法在此环境中初始化（退出码 0x80000003）。\n\n" + hint);
                return process.ExitCode;
            }
        }

        // 与主程序共存亡：单文件便携版的外壳、安装器和卸载器都把本进程视为应用本身
        // （等待它退出、按进程名结束它、退出后删除其所在目录），所以这里必须等到最后。
        process.WaitForExit();
        return process.ExitCode;
    }

    private static Process StartElectron(string electronExe, string[] args, string dataDir, bool noSandbox)
    {
        StringBuilder command = new StringBuilder();
        if (noSandbox) command.Append("--no-sandbox ");
        if (dataDir != null) command.Append("--data-dir ").Append(QuoteArgument(dataDir)).Append(' ');
        foreach (string arg in args) command.Append(QuoteArgument(arg)).Append(' ');

        ProcessStartInfo startInfo = new ProcessStartInfo();
        startInfo.FileName = electronExe;
        startInfo.Arguments = command.ToString().TrimEnd();
        startInfo.WorkingDirectory = Path.GetDirectoryName(electronExe);
        startInfo.UseShellExecute = false;
        // IDE / Agent 工具可能注入 ELECTRON_RUN_AS_NODE=1，Electron 会因此退化为纯 Node 而静默退出。
        startInfo.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        // 主进程据此监控启动器存活：启动器被结束时应用随之正常退出，不会残留占用文件的进程。
        startInfo.EnvironmentVariables["BUCT_LAUNCHER_PID"] = Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture);
        if (dataDir != null) startInfo.EnvironmentVariables["BUCT_APP_DATA_DIR"] = dataDir;
        if (noSandbox) startInfo.EnvironmentVariables["ELECTRON_DISABLE_SANDBOX"] = "1";

        try
        {
            return Process.Start(startInfo);
        }
        catch (Exception error)
        {
            ShowError("无法启动程序主文件：\n" + electronExe + "\n\n" + error.Message);
            return null;
        }
    }

    // 高完整性令牌或 UAC 被关闭时，Chromium 沙箱必然启动失败，直接跳过沙箱，
    // 避免先崩溃一次再重启。其余环境依赖上面的崩溃重试兜底。
    private static bool IsSandboxIncompatible()
    {
        return IsHighIntegrity() || IsUacDisabled();
    }

    private static bool IsHighIntegrity()
    {
        IntPtr token;
        if (!OpenProcessToken(GetCurrentProcess(), TokenQuery, out token)) return false;
        try
        {
            int length;
            GetTokenInformation(token, TokenIntegrityLevel, IntPtr.Zero, 0, out length);
            if (length <= 0) return false;
            IntPtr buffer = Marshal.AllocHGlobal(length);
            try
            {
                if (!GetTokenInformation(token, TokenIntegrityLevel, buffer, length, out length)) return false;
                // TOKEN_MANDATORY_LABEL 的第一个字段是 SID 指针；其最后一个子权限即完整性级别。
                IntPtr sid = Marshal.ReadIntPtr(buffer);
                if (sid == IntPtr.Zero) return false;
                IntPtr countPtr = GetSidSubAuthorityCount(sid);
                if (countPtr == IntPtr.Zero) return false;
                int count = Marshal.ReadByte(countPtr);
                if (count <= 0) return false;
                IntPtr rid = GetSidSubAuthority(sid, (uint)(count - 1));
                if (rid == IntPtr.Zero) return false;
                return Marshal.ReadInt32(rid) >= SecurityMandatoryHighRid;
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }
        finally
        {
            CloseHandle(token);
        }
    }

    private static bool IsUacDisabled()
    {
        try
        {
            object value = Registry.GetValue(
                @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System",
                "EnableLUA",
                1);
            return value is int && (int)value == 0;
        }
        catch
        {
            return false;
        }
    }

    private static bool HasDataDirSwitch(string[] args)
    {
        foreach (string arg in args)
        {
            if (string.Equals(arg, "--data-dir", StringComparison.OrdinalIgnoreCase) ||
                arg.StartsWith("--data-dir=", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }
        return false;
    }

    private static bool HasSwitch(string[] args, string name)
    {
        foreach (string arg in args)
        {
            if (string.Equals(arg, name, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    private static string FormatExitCode(int exitCode)
    {
        return "0x" + exitCode.ToString("X8", CultureInfo.InvariantCulture);
    }

    private static void ShowError(string message)
    {
        // MB_OK | MB_ICONERROR | MB_SETFOREGROUND
        try
        {
            MessageBoxW(IntPtr.Zero, message, "BUCT SmartClass 启动失败", 0x00000010 | 0x00010000);
        }
        catch
        {
            // 没有交互桌面时静默退出，退出码仍能说明失败。
        }
    }

    // 按 CreateProcess 的命令行规则转义：反斜杠仅在引号前需要加倍。
    private static string QuoteArgument(string arg)
    {
        if (string.IsNullOrEmpty(arg)) return "\"\"";
        StringBuilder result = new StringBuilder("\"");
        int backslashes = 0;
        foreach (char c in arg)
        {
            if (c == '\\')
            {
                backslashes++;
                continue;
            }
            if (c == '"')
            {
                result.Append('\\', backslashes * 2 + 1);
                result.Append('"');
                backslashes = 0;
                continue;
            }
            result.Append('\\', backslashes);
            backslashes = 0;
            result.Append(c);
        }
        result.Append('\\', backslashes * 2);
        result.Append('"');
        return result.ToString();
    }
}

using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using Microsoft.Win32;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(
            Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        string appDir = Path.Combine(root, "app");
        string appExe = Path.Combine(appDir, "BUCT-SmartClass.exe");
        if (!File.Exists(appExe)) return 2;

        string dataDir = Path.Combine(root, "userdata");
        bool disableSandbox = IsSandboxIncompatible();
        StringBuilder arguments = new StringBuilder();
        if (disableSandbox) arguments.Append("--no-sandbox ");
        arguments.Append("--data-dir ").Append(QuoteArgument(dataDir));
        foreach (string arg in args)
        {
            arguments.Append(' ').Append(QuoteArgument(arg));
        }

        ProcessStartInfo startInfo = new ProcessStartInfo();
        startInfo.FileName = appExe;
        startInfo.Arguments = arguments.ToString();
        startInfo.WorkingDirectory = appDir;
        startInfo.UseShellExecute = false;
        startInfo.EnvironmentVariables["BUCT_APP_DATA_DIR"] = dataDir;
        startInfo.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        if (disableSandbox)
        {
            startInfo.EnvironmentVariables["ELECTRON_DISABLE_SANDBOX"] = "1";
        }
        try
        {
            Process.Start(startInfo);
            return 0;
        }
        catch
        {
            return 1;
        }
    }

    private static bool IsSandboxIncompatible()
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

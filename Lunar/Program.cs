using Microsoft.Win32;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Lunar;

internal static class Program
{
    private const string WebsiteUrl = "https://quiet-pine-4913.mazroui-radhwen12.workers.dev/?source=lunar-app";
    private const string ProductName = "Lunar";
    private const string UninstallKeyName = "{B1A34D19-7A80-4D7B-8B68-5A1D4B89C1F2}_is1";
    private const string UninstallRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";

    private const uint MessageBoxOk = 0x00000000;
    private const uint MessageBoxYesNo = 0x00000004;
    private const uint MessageBoxIconInformation = 0x00000040;
    private const uint MessageBoxIconWarning = 0x00000030;
    private const uint MessageBoxIconError = 0x00000010;
    private const uint MessageBoxDefaultButton2 = 0x00000100;
    private const int IdYes = 6;

    [DllImport("user32.dll", EntryPoint = "MessageBoxW", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int ShowNativeMessageBox(IntPtr hWnd, string text, string caption, uint type);

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length > 0 && IsUninstallRequest(args[0]))
        {
            RunUninstallFlow();
            return 0;
        }

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = WebsiteUrl,
                UseShellExecute = true
            });

            return 0;
        }
        catch (Exception ex)
        {
            ShowNativeMessageBox(
                IntPtr.Zero,
                $"Lunar non è riuscito ad aprire il sito.\n\n{ex.Message}",
                ProductName,
                MessageBoxOk | MessageBoxIconError);

            return 1;
        }
    }

    private static bool IsUninstallRequest(string value)
    {
        return Uri.TryCreate(value, UriKind.Absolute, out Uri? uri)
            && uri.Scheme.Equals("lunar", StringComparison.OrdinalIgnoreCase)
            && uri.Host.Equals("uninstall", StringComparison.OrdinalIgnoreCase)
            && uri.IsDefaultPort
            && string.IsNullOrEmpty(uri.UserInfo)
            && (uri.AbsolutePath.Length == 0 || uri.AbsolutePath == "/")
            && string.IsNullOrEmpty(uri.Query)
            && string.IsNullOrEmpty(uri.Fragment);
    }

    private static void RunUninstallFlow()
    {
        IReadOnlyList<string> uninstallers = FindRegisteredUninstallers();

        if (uninstallers.Count == 0)
        {
            ShowNativeMessageBox(
                IntPtr.Zero,
                "Non è stata trovata un'installazione di Lunar registrata per questo account Windows. Per sicurezza non verranno eliminate cartelle o file manualmente.",
                "Disinstallazione di Lunar",
                MessageBoxOk | MessageBoxIconInformation);
            return;
        }

        string firstPrompt =
            $"Sono state individuate {uninstallers.Count} installazioni registrate di Lunar per questo account Windows.\n\nVuoi avviare la loro disinstallazione?";

        if (ShowNativeMessageBox(
                IntPtr.Zero,
                firstPrompt,
                "Prima conferma",
                MessageBoxYesNo | MessageBoxIconWarning | MessageBoxDefaultButton2) != IdYes)
        {
            return;
        }

        const string secondPrompt =
            "Conferma finale: verranno avviati i disinstallatori ufficiali di Lunar in modalità silenziosa.\n\nVerranno rimossi soltanto i componenti registrati da Lunar. I tuoi documenti e gli altri programmi non verranno toccati.\n\nProcedere definitivamente?";

        if (ShowNativeMessageBox(
                IntPtr.Zero,
                secondPrompt,
                "Seconda conferma",
                MessageBoxYesNo | MessageBoxIconWarning | MessageBoxDefaultButton2) != IdYes)
        {
            return;
        }

        int started = 0;
        var failures = new List<string>();

        foreach (string uninstaller in uninstallers)
        {
            try
            {
                Process? process = Process.Start(new ProcessStartInfo
                {
                    FileName = uninstaller,
                    Arguments = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART",
                    WorkingDirectory = Path.GetDirectoryName(uninstaller)!,
                    UseShellExecute = true
                });

                if (process is null)
                    failures.Add(Path.GetFileName(uninstaller));
                else
                    started++;
            }
            catch (Exception ex)
            {
                failures.Add($"{Path.GetFileName(uninstaller)}: {ex.Message}");
            }
        }

        if (started == 0)
        {
            ShowNativeMessageBox(
                IntPtr.Zero,
                "Non è stato possibile avviare i disinstallatori trovati. Puoi rimuovere Lunar da Impostazioni di Windows.",
                "Disinstallazione non avviata",
                MessageBoxOk | MessageBoxIconError);
            return;
        }

        string result = failures.Count == 0
            ? $"Avviati {started} disinstallatori di Lunar. Chiudi questa finestra: l'applicazione si chiuderà e la rimozione potrà terminare."
            : $"Sono stati avviati {started} disinstallatori.\n\nAlcuni non sono partiti:\n{string.Join("\n", failures)}";

        ShowNativeMessageBox(
            IntPtr.Zero,
            result,
            "Disinstallazione avviata",
            MessageBoxOk | (failures.Count == 0 ? MessageBoxIconInformation : MessageBoxIconWarning));
    }

    private static IReadOnlyList<string> FindRegisteredUninstallers()
    {
        var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        RegistryView[] views = Environment.Is64BitOperatingSystem
            ? [RegistryView.Registry64, RegistryView.Registry32]
            : [RegistryView.Registry32];

        foreach (RegistryView view in views)
        {
            try
            {
                using RegistryKey currentUser = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, view);
                using RegistryKey? uninstallRoot = currentUser.OpenSubKey(UninstallRegistryPath, writable: false);
                using RegistryKey? appEntry = uninstallRoot?.OpenSubKey(UninstallKeyName, writable: false);

                if (appEntry is null)
                    continue;

                string? displayName = appEntry.GetValue("DisplayName") as string;
                string? publisher = appEntry.GetValue("Publisher") as string;

                if (!ProductName.Equals(displayName, StringComparison.OrdinalIgnoreCase)
                    || !ProductName.Equals(publisher, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                string? uninstaller = ExtractUninstallerPath(appEntry.GetValue("UninstallString") as string);
                if (uninstaller is not null)
                    found.Add(uninstaller);
            }
            catch
            {
                // Ignore inaccessible or missing registry views and continue checking the others.
            }
        }

        return found.OrderBy(path => path, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static string? ExtractUninstallerPath(string? command)
    {
        if (string.IsNullOrWhiteSpace(command))
            return null;

        string expanded = Environment.ExpandEnvironmentVariables(command.Trim());
        string candidate;

        if (expanded.StartsWith('"'))
        {
            int closingQuote = expanded.IndexOf('"', 1);
            if (closingQuote <= 1)
                return null;

            candidate = expanded[1..closingQuote];
        }
        else
        {
            int exeEnd = expanded.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            if (exeEnd < 0)
                return null;

            candidate = expanded[..(exeEnd + 4)].Trim().Trim('"');
        }

        if (!Path.GetFileName(candidate).StartsWith("unins", StringComparison.OrdinalIgnoreCase)
            || !Path.GetExtension(candidate).Equals(".exe", StringComparison.OrdinalIgnoreCase)
            || !File.Exists(candidate))
        {
            return null;
        }

        return Path.GetFullPath(candidate);
    }
}

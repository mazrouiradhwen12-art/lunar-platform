using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;

namespace Lunar.Desktop.Services;

public sealed class PackageInstaller
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(5) };

    public async Task<string> DownloadAndVerifyAsync(
        PackageInfo package,
        string appId,
        IProgress<double>? progress,
        CancellationToken cancellationToken = default)
    {
        if (!Uri.TryCreate(package.Url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            throw new InvalidOperationException("Il download non usa un indirizzo HTTPS valido.");
        if (string.IsNullOrWhiteSpace(package.Sha256) || package.Sha256.Length != 64 || !package.Sha256.All(Uri.IsHexDigit))
            throw new InvalidOperationException("Il pacchetto non ha un checksum SHA-256 valido. Non verrà installato.");
        var fileName = Path.GetFileName(string.IsNullOrWhiteSpace(package.FileName) ? uri.AbsolutePath : package.FileName);
        if (string.IsNullOrWhiteSpace(fileName) || fileName.Contains(Path.DirectorySeparatorChar) || fileName.Contains(Path.AltDirectorySeparatorChar))
            throw new InvalidOperationException("Nome del file non valido.");

        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "Lunar");
        Directory.CreateDirectory(folder);
        var finalPath = Path.Combine(folder, fileName);
        var partialPath = finalPath + ".download";

        using var response = await Http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        response.EnsureSuccessStatusCode();
        var total = response.Content.Headers.ContentLength;
        await using (var input = await response.Content.ReadAsStreamAsync(cancellationToken))
        await using (var output = new FileStream(partialPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true))
        {
            var buffer = new byte[81920];
            long readTotal = 0;
            int read;
            while ((read = await input.ReadAsync(buffer, cancellationToken)) > 0)
            {
                await output.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                readTotal += read;
                if (total.HasValue && total.Value > 0) progress?.Report(Math.Clamp((double)readTotal / total.Value * 100d, 0, 100));
            }
        }

        string actualHash;
        await using (var file = File.OpenRead(partialPath))
            actualHash = Convert.ToHexString(await SHA256.HashDataAsync(file, cancellationToken)).ToLowerInvariant();

        if (!CryptographicOperations.FixedTimeEquals(
            Convert.FromHexString(actualHash),
            Convert.FromHexString(package.Sha256.ToLowerInvariant())))
        {
            File.Delete(partialPath);
            throw new InvalidDataException("Il checksum SHA-256 non corrisponde. Il file scaricato è stato eliminato.");
        }

        File.Move(partialPath, finalPath, overwrite: true);
        progress?.Report(100);
        return finalPath;
    }

    public async Task<string> InstallAsync(string downloadedFile, string selectedPlatform, CancellationToken cancellationToken = default)
    {
        if (OperatingSystem.IsWindows())
        {
            if (selectedPlatform == "windows")
            {
                Process.Start(new ProcessStartInfo { FileName = downloadedFile, UseShellExecute = true });
                return "Installer Windows avviato. Completa la procedura guidata per terminare l'installazione.";
            }
            return "Pacchetto RPM scaricato. Windows non può installare un pacchetto RPM.";
        }

        if (OperatingSystem.IsLinux())
        {
            if (selectedPlatform == "windows")
            {
                var wine = FindExecutable("wine");
                if (wine is null) return "Wine non risulta installato. Il file EXE è stato scaricato nella cartella Download/Lunar; consulta la guida Wine sul sito.";
                var process = Process.Start(new ProcessStartInfo
                {
                    FileName = wine,
                    UseShellExecute = false,
                    ArgumentList = { downloadedFile }
                }) ?? throw new InvalidOperationException("Non è stato possibile avviare Wine.");
                await process.WaitForExitAsync(cancellationToken);
                return process.ExitCode == 0
                    ? "Il programma Windows avviato tramite Wine si è chiuso con esito positivo. Verifica la schermata finale del setup."
                    : "Wine ha terminato con codice " + process.ExitCode + ". Consulta la guida di compatibilità.";
            }

            var pkexec = FindExecutable("pkexec");
            if (pkexec is null) return "pkexec non è disponibile. Il pacchetto è stato scaricato; consulta la guida per installarlo tramite il gestore software.";
            var install = new ProcessStartInfo { FileName = pkexec, UseShellExecute = false };
            install.ArgumentList.Add("dnf");
            install.ArgumentList.Add("install");
            install.ArgumentList.Add("--assumeyes");
            install.ArgumentList.Add(downloadedFile);
            using var process = Process.Start(install) ?? throw new InvalidOperationException("Non è stato possibile avviare il gestore pacchetti.");
            await process.WaitForExitAsync(cancellationToken);
            return process.ExitCode == 0
                ? "Installazione RPM completata."
                : "Il gestore pacchetti ha terminato con codice " + process.ExitCode + ". Controlla la richiesta di autorizzazione e i dettagli del pacchetto.";
        }

        return "Sistema operativo non supportato per l'installazione automatica.";
    }

    private static string? FindExecutable(string name)
    {
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var directory in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(directory, name);
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }
}

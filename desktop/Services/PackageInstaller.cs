using System.Diagnostics;
using System.Security.Cryptography;

namespace Lunar.Desktop.Services;

public sealed class PackageInstaller
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(5) };
    private const long MaximumPackageBytes = 1_500_000_000;
    private const string WorkerHost = "quiet-pine-4913.mazroui-radhwen12.workers.dev";

    public static bool IsWorkerPackageUrl(string value, string routePlatform, string sha256)
    {
        if (routePlatform is not ("windows" or "rpm")
            || sha256 is not { Length: 64 }
            || !sha256.All(Uri.IsHexDigit)
            || !Uri.TryCreate(value, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps
            || !string.Equals(uri.Host, WorkerHost, StringComparison.OrdinalIgnoreCase)
            || uri.Port != 443
            || !string.IsNullOrEmpty(uri.UserInfo)
            || !string.IsNullOrEmpty(uri.Fragment))
            return false;

        var segments = uri.AbsolutePath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var lunarSelfUpdate = segments.Length == 3
            && segments[0] == "download"
            && segments[1] == "lunar"
            && segments[2] == routePlatform;
        var catalogPackage = segments.Length == 4
            && segments[0] == "download"
            && segments[1] == "apps"
            && segments[3] == routePlatform
            && !string.IsNullOrEmpty(segments[2])
            && segments[2] is not ("." or "..")
            && !segments[2].Contains("..")
            && segments[2].All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '.' or '_' or '-');
        if (!lunarSelfUpdate && !catalogPackage)
            return false;

        return string.Equals(
            uri.Query,
            "?sha256=" + sha256.ToLowerInvariant(),
            StringComparison.Ordinal);
    }

    public async Task<string> DownloadAndVerifyAsync(
        PackageInfo package,
        IProgress<double>? progress,
        CancellationToken cancellationToken = default)
    {
        if (!Uri.TryCreate(package.Url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            throw new InvalidOperationException("Il download non usa un indirizzo HTTPS valido.");
        if (string.IsNullOrWhiteSpace(package.Sha256) || package.Sha256.Length != 64 || !package.Sha256.All(Uri.IsHexDigit))
            throw new InvalidOperationException("Il pacchetto non ha un checksum SHA-256 valido. Non verrà installato.");

        var requestedName = string.IsNullOrWhiteSpace(package.FileName)
            ? Path.GetFileName(Uri.UnescapeDataString(uri.AbsolutePath))
            : package.FileName.Trim();
        if (string.IsNullOrWhiteSpace(requestedName)
            || requestedName is "." or ".."
            || requestedName.Contains('/') || requestedName.Contains('\\')
            || requestedName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0
            || requestedName.IndexOfAny(new[] { '<', '>', ':', '"', '|', '?', '*' }) >= 0
            || requestedName.Any(char.IsControl))
            throw new InvalidOperationException("Nome del file non valido o contenente un percorso.");

        var routePlatform = requestedName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
            ? "windows"
            : requestedName.EndsWith(".rpm", StringComparison.OrdinalIgnoreCase) ? "rpm" : "";
        if (!IsWorkerPackageUrl(package.Url, routePlatform, package.Sha256))
            throw new InvalidOperationException("Il pacchetto non proviene dal proxy download ufficiale di Lunar.");

        var fileName = requestedName;
        var downloads = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "Lunar");
        Directory.CreateDirectory(downloads);
        var finalPath = Path.Combine(downloads, fileName);
        if (File.Exists(finalPath))
        {
            var extension = Path.GetExtension(fileName);
            var stem = Path.GetFileNameWithoutExtension(fileName);
            finalPath = Path.Combine(downloads, stem + "-" + Guid.NewGuid().ToString("N")[..8] + extension);
        }
        var partialPath = finalPath + "." + Guid.NewGuid().ToString("N") + ".download";

        try
        {
            using var response = await Http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            response.EnsureSuccessStatusCode();

            if (response.RequestMessage?.RequestUri is not Uri finalUri
                || !IsWorkerPackageUrl(finalUri.ToString(), routePlatform, package.Sha256))
                throw new InvalidOperationException("Il proxy Lunar ha reindirizzato il download fuori dal percorso ufficiale.");
            if (response.Content.Headers.ContentLength is long length && length > MaximumPackageBytes)
                throw new InvalidOperationException("Il pacchetto supera il limite di dimensione consentito.");

            var total = response.Content.Headers.ContentLength;
            await using (var input = await response.Content.ReadAsStreamAsync(cancellationToken))
            await using (var output = new FileStream(partialPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true))
            {
                var buffer = new byte[81920];
                long readTotal = 0;
                int read;
                while ((read = await input.ReadAsync(buffer, cancellationToken)) > 0)
                {
                    readTotal += read;
                    if (readTotal > MaximumPackageBytes)
                        throw new InvalidOperationException("Il pacchetto supera il limite di dimensione consentito.");
                    await output.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                    if (total.HasValue && total.Value > 0)
                        progress?.Report(Math.Clamp((double)readTotal / total.Value * 100d, 0, 100));
                }
            }

            string actualHash;
            await using (var file = File.OpenRead(partialPath))
                actualHash = Convert.ToHexString(await SHA256.HashDataAsync(file, cancellationToken)).ToLowerInvariant();

            var expectedBytes = Convert.FromHexString(package.Sha256.ToLowerInvariant());
            var actualBytes = Convert.FromHexString(actualHash);
            if (!CryptographicOperations.FixedTimeEquals(actualBytes, expectedBytes))
                throw new InvalidDataException("Il checksum SHA-256 non corrisponde. Il file scaricato è stato rimosso.");

            File.Move(partialPath, finalPath, overwrite: true);
            progress?.Report(100);
            return finalPath;
        }
        catch
        {
            try { if (File.Exists(partialPath)) File.Delete(partialPath); } catch { }
            throw;
        }
    }

    public Process StartSelfUpdate(string downloadedFile, string selectedPlatform)
    {
        if (!File.Exists(downloadedFile))
            throw new FileNotFoundException("Il pacchetto Lunar scaricato non è più presente.", downloadedFile);

        if (OperatingSystem.IsWindows() && selectedPlatform == "windows"
            && downloadedFile.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            return Process.Start(new ProcessStartInfo
            {
                FileName = downloadedFile,
                UseShellExecute = true
            }) ?? throw new InvalidOperationException("Non è stato possibile avviare il setup di aggiornamento Lunar.");
        }

        if (OperatingSystem.IsLinux() && selectedPlatform == "rpm"
            && downloadedFile.EndsWith(".rpm", StringComparison.OrdinalIgnoreCase))
        {
            var pkexec = FindExecutable("pkexec")
                ?? throw new InvalidOperationException("pkexec non è disponibile. Il pacchetto è verificato e si trova in Download/Lunar; installalo con il gestore software.");
            var dnf = FindExecutable("dnf")
                ?? throw new InvalidOperationException("dnf non è disponibile su questo sistema. Il pacchetto è verificato e si trova in Download/Lunar.");
            var start = new ProcessStartInfo { FileName = pkexec, UseShellExecute = false };
            start.ArgumentList.Add(dnf);
            start.ArgumentList.Add("install");
            start.ArgumentList.Add("--assumeyes");
            start.ArgumentList.Add(downloadedFile);
            return Process.Start(start)
                ?? throw new InvalidOperationException("Non è stato possibile avviare l'aggiornamento RPM.");
        }

        throw new InvalidOperationException("Il pacchetto Lunar non è compatibile con il sistema operativo corrente.");
    }

    public async Task<string> InstallAsync(string downloadedFile, string selectedPlatform, CancellationToken cancellationToken = default)
    {
        if (!File.Exists(downloadedFile))
            throw new FileNotFoundException("Il file scaricato non è più presente.", downloadedFile);

        if (OperatingSystem.IsWindows())
        {
            if (selectedPlatform == "windows")
            {
                using var windowsInstallerProcess = Process.Start(new ProcessStartInfo { FileName = downloadedFile, UseShellExecute = true })
                    ?? throw new InvalidOperationException("Non è stato possibile avviare il setup Windows.");
                await windowsInstallerProcess.WaitForExitAsync(cancellationToken);
                return windowsInstallerProcess.ExitCode == 0
                    ? "Installazione Windows completata."
                    : "Il setup Windows è terminato con codice " + windowsInstallerProcess.ExitCode + ".";
            }
            return "Pacchetto RPM scaricato e verificato. Windows non può installare un pacchetto RPM.";
        }

        if (OperatingSystem.IsLinux())
        {
            if (selectedPlatform == "windows")
            {
                var wine = FindExecutable("wine");
                if (wine is null)
                    return "Wine non risulta installato. Il file EXE è stato scaricato e verificato nella cartella Download/Lunar; consulta la guida Wine sul sito.";
                using var wineInstallerProcess = Process.Start(new ProcessStartInfo
                {
                    FileName = wine,
                    UseShellExecute = false,
                    ArgumentList = { downloadedFile }
                }) ?? throw new InvalidOperationException("Non è stato possibile avviare Wine.");
                await wineInstallerProcess.WaitForExitAsync(cancellationToken);
                return wineInstallerProcess.ExitCode == 0
                    ? "Il setup Windows avviato tramite Wine si è chiuso con codice 0. Verifica manualmente che il programma sia stato installato: Lunar non può confermarlo automaticamente."
                    : "Wine ha terminato con codice " + wineInstallerProcess.ExitCode + ". Consulta la guida di compatibilità.";
            }

            var pkexec = FindExecutable("pkexec");
            if (pkexec is null)
                return "pkexec non è disponibile. Il pacchetto RPM è stato scaricato e verificato; consulta la guida per installarlo tramite il gestore software.";

            var install = new ProcessStartInfo { FileName = pkexec, UseShellExecute = false };
            install.ArgumentList.Add("dnf");
            install.ArgumentList.Add("install");
            install.ArgumentList.Add("--assumeyes");
            install.ArgumentList.Add(downloadedFile);
            using var rpmInstallerProcess = Process.Start(install)
                ?? throw new InvalidOperationException("Non è stato possibile avviare il gestore pacchetti.");
            await rpmInstallerProcess.WaitForExitAsync(cancellationToken);
            return rpmInstallerProcess.ExitCode == 0
                ? "Installazione RPM completata."
                : "Il gestore pacchetti ha terminato con codice " + rpmInstallerProcess.ExitCode + ". Controlla la richiesta di autorizzazione e i dettagli del pacchetto.";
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

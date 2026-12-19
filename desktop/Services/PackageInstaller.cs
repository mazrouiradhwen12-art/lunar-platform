using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace Lunar.Desktop.Services;

public sealed class PackageInstaller
{
    private readonly HttpClient _http;
    private readonly string? _downloadsDirectoryOverride;
    private const long MaximumPackageBytes = 1_500_000_000;

    public PackageInstaller(HttpMessageHandler? handler = null, string? downloadsDirectory = null)
    {
        _http = new HttpClient(
            handler ?? new HttpClientHandler { AllowAutoRedirect = false })
        {
            Timeout = TimeSpan.FromMinutes(5)
        };
        _downloadsDirectoryOverride = downloadsDirectory;
    }

    public static bool IsWorkerPackageUrl(string value, string routePlatform, string sha256)
    {
        if (routePlatform is not ("windows" or "rpm")
            || sha256 is not { Length: 64 }
            || !sha256.All(Uri.IsHexDigit)
            || !Uri.TryCreate(value, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps
            || !WorkerApiConfiguration.IsConfiguredWorkerUri(uri))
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
        if (package.Size < 0 || package.Size > MaximumPackageBytes)
            throw new InvalidOperationException("La dimensione dichiarata del pacchetto non è valida o supera il limite consentito.");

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

        var downloads = _downloadsDirectoryOverride
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "Lunar");
        Directory.CreateDirectory(downloads);
        var finalPath = Path.Combine(downloads, requestedName);
        if (File.Exists(finalPath))
        {
            var extension = Path.GetExtension(requestedName);
            var stem = Path.GetFileNameWithoutExtension(requestedName);
            finalPath = Path.Combine(downloads, stem + "-" + Guid.NewGuid().ToString("N")[..8] + extension);
        }

        // A deterministic partial path lets a later attempt resume this same verified package.
        var partialPath = finalPath + ".download";
        var sidecarPath = partialPath + ".sha256";
        var expectedHash = package.Sha256.ToLowerInvariant();
        if (File.Exists(partialPath))
        {
            var savedHash = File.Exists(sidecarPath) ? File.ReadAllText(sidecarPath).Trim() : "";
            var partialLength = new FileInfo(partialPath).Length;
            if (!string.Equals(savedHash, expectedHash, StringComparison.OrdinalIgnoreCase)
                || partialLength > MaximumPackageBytes
                || (package.Size > 0 && partialLength > package.Size))
            {
                TryDelete(partialPath);
                TryDelete(sidecarPath);
            }
        }

        long startOffset = File.Exists(partialPath) ? new FileInfo(partialPath).Length : 0;
        if (startOffset > 0 && package.Size > 0 && startOffset == package.Size)
        {
            var completedHash = await HashFileAsync(partialPath, cancellationToken);
            if (FixedHashEquals(completedHash, expectedHash))
            {
                File.Move(partialPath, finalPath, overwrite: true);
                TryDelete(sidecarPath);
                progress?.Report(100);
                return finalPath;
            }
            TryDelete(partialPath);
            TryDelete(sidecarPath);
            startOffset = 0;
        }

        await File.WriteAllTextAsync(sidecarPath, expectedHash, cancellationToken);
        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        if (startOffset > 0)
            request.Headers.Range = new RangeHeaderValue(startOffset, null);

        using var response = await _http.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);

        // A stale partial file can be longer than the current GitHub asset.
        // HTTP 416 means the saved Range is no longer valid, so discard it rather
        // than preserving a partial file that would fail on every future retry.
        if (response.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable && startOffset > 0)
        {
            TryDelete(partialPath);
            TryDelete(sidecarPath);
            throw new IOException("Il punto di ripresa non è più valido. Il file parziale è stato eliminato: avvia di nuovo il download completo.");
        }

        response.EnsureSuccessStatusCode();

        if (response.RequestMessage?.RequestUri is not Uri finalUri
            || !IsWorkerPackageUrl(finalUri.ToString(), routePlatform, package.Sha256))
            throw new InvalidOperationException("Il proxy Lunar ha reindirizzato il download fuori dal percorso ufficiale.");

        if (response.Content.Headers.ContentLength is long contentLength
            && (contentLength < 0 || contentLength > MaximumPackageBytes))
            throw new InvalidDataException("La risposta del server supera il limite di dimensione consentito.");

        var append = false;
        long offsetForProgress = 0;
        if (response.StatusCode == HttpStatusCode.PartialContent)
        {
            var contentRange = response.Content.Headers.ContentRange;
            if (startOffset <= 0
                || contentRange is null
                || !string.Equals(contentRange.Unit, "bytes", StringComparison.OrdinalIgnoreCase)
                || contentRange.From != startOffset
                || (package.Size > 0 && contentRange.Length.HasValue && contentRange.Length.Value != package.Size))
            {
                TryDelete(partialPath);
                TryDelete(sidecarPath);
                throw new InvalidDataException("Il server ha restituito un intervallo di download non valido. Riprova il download completo.");
            }

            append = true;
            offsetForProgress = startOffset;
        }
        else if (response.StatusCode == HttpStatusCode.OK)
        {
            // Some servers ignore Range. Restart from byte zero instead of appending a full file.
            append = false;
            offsetForProgress = 0;
            startOffset = 0;
        }
        else
        {
            TryDelete(partialPath);
            TryDelete(sidecarPath);
            throw new InvalidDataException("Risposta HTTP inattesa durante il download.");
        }

        var totalBytes = package.Size > 0
            ? package.Size
            : response.Content.Headers.ContentRange?.Length
                ?? (response.Content.Headers.ContentLength.HasValue
                    ? offsetForProgress + response.Content.Headers.ContentLength.Value
                    : 0);

        await using (var input = await response.Content.ReadAsStreamAsync(cancellationToken))
        await using (var output = new FileStream(
            partialPath,
            append ? FileMode.Append : FileMode.Create,
            FileAccess.Write,
            FileShare.None,
            81920,
            useAsync: true))
        {
            var buffer = new byte[81920];
            long receivedThisRequest = 0;
            int read;
            while ((read = await input.ReadAsync(buffer, cancellationToken)) > 0)
            {
                receivedThisRequest += read;
                var totalReceived = offsetForProgress + receivedThisRequest;
                if (totalReceived > MaximumPackageBytes || (package.Size > 0 && totalReceived > package.Size))
                    throw new InvalidDataException("Il pacchetto supera la dimensione prevista. Il file parziale è stato conservato solo se può essere ripreso in sicurezza.");
                await output.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                if (totalBytes > 0)
                    progress?.Report(Math.Clamp((double)totalReceived / totalBytes * 100d, 0, 100));
            }

            await output.FlushAsync(cancellationToken);
        }

        var actualSize = new FileInfo(partialPath).Length;
        if (actualSize > MaximumPackageBytes)
        {
            TryDelete(partialPath);
            TryDelete(sidecarPath);
            throw new InvalidDataException("Il pacchetto supera il limite di dimensione consentito.");
        }
        if (package.Size > 0 && actualSize != package.Size)
            throw new IOException($"Download incompleto ({actualSize} di {package.Size} byte). Riprova: Lunar riprenderà dal punto raggiunto.");

        var actualHash = await HashFileAsync(partialPath, cancellationToken);
        if (!FixedHashEquals(actualHash, expectedHash))
        {
            TryDelete(partialPath);
            TryDelete(sidecarPath);
            throw new InvalidDataException("Il checksum SHA-256 non corrisponde. Il file parziale è stato rimosso.");
        }

        File.Move(partialPath, finalPath, overwrite: true);
        TryDelete(sidecarPath);
        progress?.Report(100);
        return finalPath;
    }

    private static async Task<string> HashFileAsync(string path, CancellationToken cancellationToken)
    {
        await using var file = File.OpenRead(path);
        var hash = await SHA256.HashDataAsync(file, cancellationToken);
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static bool FixedHashEquals(string actualHex, string expectedHex)
    {
        if (actualHex.Length != 64 || expectedHex.Length != 64)
            return false;
        try
        {
            return CryptographicOperations.FixedTimeEquals(
                Convert.FromHexString(actualHex),
                Convert.FromHexString(expectedHex));
        }
        catch (FormatException) { return false; }
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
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

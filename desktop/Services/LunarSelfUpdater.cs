using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Lunar.Desktop.Services;

public sealed class LunarSelfUpdater
{
    private static readonly Uri MetadataUri = WorkerApiConfiguration.Endpoint("api/downloads/lunar");
    private static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(30) };
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true
    };

    public static Version CurrentVersion
    {
        get
        {
            var version = Assembly.GetExecutingAssembly().GetName().Version ?? new Version(0, 0, 0);
            return new Version(version.Major, Math.Max(0, version.Minor), Math.Max(0, version.Build));
        }
    }

    public async Task<LunarSelfUpdate?> CheckAsync(string platform, CancellationToken cancellationToken = default)
    {
        if (platform is not ("windows" or "rpm"))
            return null;

        using var response = await Http.GetAsync(MetadataUri, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        var metadata = await JsonSerializer.DeserializeAsync<LunarReleaseMetadata>(stream, JsonOptions, cancellationToken)
            ?? throw new InvalidDataException("Il Worker ha restituito metadati release vuoti.");

        var releaseTag = metadata.Version.Trim();
        if (releaseTag.StartsWith("v", StringComparison.OrdinalIgnoreCase))
            releaseTag = releaseTag[1..];
        if (!Version.TryParse(releaseTag, out var remoteVersion))
            throw new InvalidDataException("La versione della release Lunar non è un SemVer valido.");

        if (remoteVersion <= CurrentVersion)
            return null;

        var package = platform == "windows" ? metadata.Windows : metadata.Rpm;
        if (package is null)
            return null;

        var extension = platform == "windows" ? ".exe" : ".rpm";
        if (!package.Name.EndsWith(extension, StringComparison.OrdinalIgnoreCase)
            || package.Size <= 0
            || !string.Equals(package.Version, metadata.Version, StringComparison.OrdinalIgnoreCase)
            || package.Sha256.Length != 64
            || !package.Sha256.All(Uri.IsHexDigit)
            || !PackageInstaller.IsWorkerPackageUrl(package.Url, platform, package.Sha256))
            throw new InvalidDataException("Il pacchetto di aggiornamento non rispetta i controlli di origine, versione o SHA-256.");

        var info = new PackageInfo
        {
            Url = package.Url,
            FileName = package.Name,
            Size = package.Size,
            Sha256 = package.Sha256.ToLowerInvariant(),
            Version = metadata.Version
        };
        return new LunarSelfUpdate(metadata.Version, remoteVersion, platform, info);
    }
}

public sealed record LunarSelfUpdate(string ReleaseTag, Version Version, string Platform, PackageInfo Package);

public sealed class LunarReleaseMetadata
{
    [JsonPropertyName("version")] public string Version { get; set; } = "";
    [JsonPropertyName("windows")] public LunarReleasePackage? Windows { get; set; }
    [JsonPropertyName("rpm")] public LunarReleasePackage? Rpm { get; set; }
}

public sealed class LunarReleasePackage
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("size")] public long Size { get; set; }
    [JsonPropertyName("sha256")] public string Sha256 { get; set; } = "";
    [JsonPropertyName("version")] public string Version { get; set; } = "";
    [JsonPropertyName("url")] public string Url { get; set; } = "";
}

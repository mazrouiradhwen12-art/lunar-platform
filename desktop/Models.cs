using System.Text.Json.Serialization;

namespace Lunar.Desktop;

public sealed class CatalogResponse
{
    [JsonPropertyName("apps")] public List<LunarApp> Apps { get; set; } = [];
}

public sealed class LunarApp
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("developer")] public string Developer { get; set; } = "";
    [JsonPropertyName("category")] public string Category { get; set; } = "";
    [JsonPropertyName("version")] public string Version { get; set; } = "";
    [JsonPropertyName("subtitle")] public string Subtitle { get; set; } = "";
    [JsonPropertyName("shortDescription")] public string ShortDescription { get; set; } = "";
    [JsonPropertyName("description")] public string Description { get; set; } = "";
    [JsonPropertyName("features")] public List<string> Features { get; set; } = [];
    [JsonPropertyName("requirements")] public List<string> Requirements { get; set; } = [];
    [JsonPropertyName("graphics")] public AppGraphics Graphics { get; set; } = new();
    [JsonPropertyName("compatibility")] public AppCompatibility Compatibility { get; set; } = new();
    [JsonPropertyName("packages")] public AppPackages Packages { get; set; } = new();
    [JsonPropertyName("guides")] public AppGuides Guides { get; set; } = new();
    [JsonPropertyName("changelog")] public List<string> Changelog { get; set; } = [];
    [JsonPropertyName("status")] public string Status { get; set; } = "published";
}

public sealed class AppGraphics
{
    [JsonPropertyName("icon")] public string Icon { get; set; } = "";
    [JsonPropertyName("banner")] public string Banner { get; set; } = "";
    [JsonPropertyName("cover")] public string Cover { get; set; } = "";
    [JsonPropertyName("screenshots")] public List<string> Screenshots { get; set; } = [];
}
public sealed class AppCompatibility
{
    [JsonPropertyName("windows")] public PlatformCompatibility Windows { get; set; } = new();
    [JsonPropertyName("fedora")] public PlatformCompatibility Fedora { get; set; } = new();
    [JsonPropertyName("nobara")] public PlatformCompatibility Nobara { get; set; } = new();
}
public sealed class PlatformCompatibility
{
    [JsonPropertyName("available")] public bool Available { get; set; }
    [JsonPropertyName("minimumVersion")] public string MinimumVersion { get; set; } = "";
    [JsonPropertyName("architectures")] public List<string> Architectures { get; set; } = [];
    [JsonPropertyName("installModes")] public List<string> InstallModes { get; set; } = [];
}
public sealed class AppPackages
{
    [JsonPropertyName("windows")] public PackageInfo Windows { get; set; } = new();
    [JsonPropertyName("rpm")] public PackageInfo Rpm { get; set; } = new();
}
public sealed class PackageInfo
{
    [JsonPropertyName("url")] public string Url { get; set; } = "";
    [JsonPropertyName("fileName")] public string FileName { get; set; } = "";
    [JsonPropertyName("size")] public long Size { get; set; }
    [JsonPropertyName("releaseTag")] public string ReleaseTag { get; set; } = "";
    [JsonPropertyName("assetId")] public long? AssetId { get; set; }
    [JsonPropertyName("sha256")] public string Sha256 { get; set; } = "";
    [JsonPropertyName("version")] public string Version { get; set; } = "";
    [JsonPropertyName("releaseUrl")] public string ReleaseUrl { get; set; } = "";
    [JsonPropertyName("architectures")] public List<string> Architectures { get; set; } = [];
}
public sealed class AppGuides
{
    [JsonPropertyName("windows")] public TextGuide Windows { get; set; } = new();
    [JsonPropertyName("wine")] public TextGuide Wine { get; set; } = new();
    [JsonPropertyName("linuxGui")] public TextGuide LinuxGui { get; set; } = new();
    [JsonPropertyName("terminal")] public TerminalGuide Terminal { get; set; } = new();
    [JsonPropertyName("troubleshooting")] public List<TroubleshootingEntry> Troubleshooting { get; set; } = [];
}
public sealed class TroubleshootingEntry
{
    [JsonPropertyName("problem")] public string Problem { get; set; } = "";
    [JsonPropertyName("solution")] public string Solution { get; set; } = "";
}
public sealed class TextGuide { [JsonPropertyName("instructions")] public string Instructions { get; set; } = ""; }
public sealed class TerminalGuide { [JsonPropertyName("commands")] public List<string> Commands { get; set; } = []; }

public sealed class LocalState
{
    public string OsPreference { get; set; } = "auto";
    public string UpdateMode { get; set; } = "manual";
    public Dictionary<string, string> AppPreferences { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public HashSet<string> Favorites { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, string> InstalledVersions { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public List<DownloadRecord> Downloads { get; set; } = [];
}
public sealed class DownloadRecord
{
    public string AppId { get; set; } = "";
    public string AppName { get; set; } = "";
    public string Version { get; set; } = "";
    public string FileName { get; set; } = "";
    public string Platform { get; set; } = "";
    public string Status { get; set; } = "";
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

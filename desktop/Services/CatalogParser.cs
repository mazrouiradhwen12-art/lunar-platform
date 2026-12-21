using System.Text.Json;
using System.Text.Json.Serialization;
using Lunar.Desktop.Services;

namespace Lunar.Desktop;

public static class CatalogParser
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new LenientLongConverter(), new LenientStringListConverter() }
    };

    public static async Task<CatalogResponse> ParseResponseAsync(HttpResponseMessage response, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        response.EnsureSuccessStatusCode();
        var payload = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
        if (string.IsNullOrWhiteSpace(payload))
            throw new JsonException("Il server ha restituito una risposta vuota.");
        return Parse(payload);
    }

    public static CatalogResponse Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        if (document.RootElement.ValueKind != JsonValueKind.Object
            || !document.RootElement.TryGetProperty("apps", out var apps)
            || apps.ValueKind != JsonValueKind.Array)
            throw new JsonException("La risposta del catalogo non contiene un array apps valido.");

        var result = new CatalogResponse();
        foreach (var item in apps.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            try
            {
                var app = JsonSerializer.Deserialize<LunarApp>(item.GetRawText(), Options);
                if (app is null || string.IsNullOrWhiteSpace(app.Id) || string.IsNullOrWhiteSpace(app.Name))
                    continue;

                app.Developer ??= "";
                app.Category ??= "Altro";
                app.Version ??= "";
                app.Subtitle ??= "";
                app.ShortDescription ??= "";
                app.Description ??= "";
                app.Features ??= [];
                app.Requirements ??= [];
                app.Changelog ??= [];
                app.Graphics ??= new AppGraphics();
                app.Compatibility ??= new AppCompatibility();
                app.Packages ??= new AppPackages();
                app.Guides ??= new AppGuides();
                app.Graphics.Screenshots ??= [];
                app.Compatibility.Windows ??= new PlatformCompatibility();
                app.Compatibility.Fedora ??= new PlatformCompatibility();
                app.Compatibility.Nobara ??= new PlatformCompatibility();
                app.Packages.Windows ??= new PackageInfo();
                app.Packages.Rpm ??= new PackageInfo();
                app.Guides.Windows ??= new TextGuide();
                app.Guides.Wine ??= new TextGuide();
                app.Guides.LinuxGui ??= new TextGuide();
                app.Guides.Terminal ??= new TerminalGuide();
                app.Guides.Troubleshooting ??= [];

                SanitizePackage(app.Packages.Windows, app.Compatibility.Windows);
                SanitizePackage(app.Packages.Rpm, app.Compatibility.Fedora, app.Compatibility.Nobara);
                app.Graphics.Icon = SafeImageUrl(app.Graphics.Icon);
                app.Graphics.Banner = SafeImageUrl(app.Graphics.Banner);
                app.Graphics.Cover = SafeImageUrl(app.Graphics.Cover);
                app.Graphics.Screenshots = app.Graphics.Screenshots.Where(IsSafeImageUrl).ToList();
                result.Apps.Add(app);
            }
            catch (Exception ex)
            {
                LunarLog.Write("CatalogParser: app scartata: " + ex.Message);
            }
        }
        return result;
    }

    private static void SanitizePackage(PackageInfo package, params PlatformCompatibility[] compatibility)
    {
        package.Url ??= "";
        package.FileName ??= "";
        package.Sha256 ??= "";
        package.ReleaseTag ??= "";
        package.ReleaseUrl ??= "";
        package.Version ??= "";
        package.Architectures ??= [];
        if (!IsSafeWorkerUrl(package.Url))
        {
            package.Url = "";
            foreach (var item in compatibility) item.Available = false;
        }
        if (!string.IsNullOrEmpty(package.ReleaseUrl) && !IsSafeWorkerUrl(package.ReleaseUrl))
            package.ReleaseUrl = "";
        if (package.Size < 0) package.Size = 0;
    }

    private static bool IsSafeWorkerUrl(string? value) =>
        string.IsNullOrWhiteSpace(value)
        || (Uri.TryCreate(value, UriKind.Absolute, out var uri)
            && uri.Scheme == Uri.UriSchemeHttps
            && WorkerApiConfiguration.IsConfiguredWorkerUri(uri)
            && uri.AbsolutePath.StartsWith("/download/", StringComparison.Ordinal)
            && string.IsNullOrEmpty(uri.UserInfo));

    private static bool IsSafeImageUrl(string? value) =>
        !string.IsNullOrWhiteSpace(value)
        && Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps
        && WorkerApiConfiguration.IsMediaUrl(value);

    private static string SafeImageUrl(string? value) => IsSafeImageUrl(value) ? value! : "";


    private sealed class LenientStringListConverter : JsonConverter<List<string>>
    {
        public override List<string> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType != JsonTokenType.StartArray)
            {
                using var ignored = JsonDocument.ParseValue(ref reader);
                return [];
            }
            var values = new List<string>();
            while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
            {
                if (reader.TokenType == JsonTokenType.String)
                {
                    var value = reader.GetString();
                    if (!string.IsNullOrWhiteSpace(value)) values.Add(value);
                }
                else
                {
                    using var ignored = JsonDocument.ParseValue(ref reader);
                }
            }
            return values;
        }

        public override void Write(Utf8JsonWriter writer, List<string> value, JsonSerializerOptions options) =>
            JsonSerializer.Serialize(writer, value, options);
    }

    private sealed class LenientLongConverter : JsonConverter<long>
    {
        public override long Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.Number && reader.TryGetInt64(out var number)) return number;
            if (reader.TokenType == JsonTokenType.String
                && long.TryParse(reader.GetString(), out number) && number >= 0) return number;
            if (reader.TokenType == JsonTokenType.Null) return 0;
            if (reader.TokenType == JsonTokenType.String) return 0;
            throw new JsonException("Valore numerico non valido.");
        }
        public override void Write(Utf8JsonWriter writer, long value, JsonSerializerOptions options) => writer.WriteNumberValue(value);
    }
}

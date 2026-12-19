namespace Lunar.Desktop.Services;

public static class WorkerApiConfiguration
{
    public const string ProductionBaseUrl = "https://quiet-pine-4913.mazroui-radhwen12.workers.dev";
    private static readonly Uri ConfiguredBaseUri = ResolveBaseUri(Environment.GetEnvironmentVariable("LUNAR_API_BASE"));

    public static Uri BaseUri => ConfiguredBaseUri;
    public static string DisplayBaseUrl => ConfiguredBaseUri.AbsoluteUri.TrimEnd('/');

    public static Uri Endpoint(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || path.StartsWith("/", StringComparison.Ordinal))
            throw new ArgumentException("Il percorso API deve essere relativo.", nameof(path));
        return new Uri(ConfiguredBaseUri, path);
    }

    public static Uri ResolveBaseUri(string? configuredValue)
    {
        var value = string.IsNullOrWhiteSpace(configuredValue) ? ProductionBaseUrl : configuredValue.Trim();
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || !IsAllowedBaseUri(uri))
            throw new InvalidOperationException("LUNAR_API_BASE deve essere un URL HTTPS su un host *.workers.dev o sul Worker ufficiale Lunar configurato.");
        return new Uri(uri.GetLeftPart(UriPartial.Authority) + "/", UriKind.Absolute);
    }

    public static bool IsAllowedBaseUri(Uri uri)
    {
        if (uri is null || uri.Scheme != Uri.UriSchemeHttps || uri.Port != 443
            || !string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Query)
            || !string.IsNullOrEmpty(uri.Fragment) || uri.AbsolutePath is not ("/" or ""))
            return false;

        var host = uri.Host.TrimEnd('.');
        return host.EndsWith(".workers.dev", StringComparison.OrdinalIgnoreCase)
            || string.Equals(host, "quiet-pine-4913.mazroui-radhwen12.workers.dev", StringComparison.OrdinalIgnoreCase);
    }

    public static bool IsConfiguredWorkerUri(Uri uri)
    {
        return IsAllowedBaseUri(new Uri(uri.GetLeftPart(UriPartial.Authority) + "/", UriKind.Absolute))
            && string.Equals(uri.Host, ConfiguredBaseUri.Host, StringComparison.OrdinalIgnoreCase)
            && uri.Port == 443
            && string.IsNullOrEmpty(uri.UserInfo)
            && string.IsNullOrEmpty(uri.Fragment);
    }

    public static bool IsMediaUrl(string value)
    {
        return Uri.TryCreate(value, UriKind.Absolute, out var uri)
            && IsConfiguredWorkerUri(uri)
            && uri.AbsolutePath.StartsWith("/media/", StringComparison.Ordinal)
            && string.IsNullOrEmpty(uri.Query);
    }
}

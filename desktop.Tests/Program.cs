using Lunar.Desktop;
using Lunar.Desktop.Services;

static void Check(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

var production = WorkerApiConfiguration.ResolveBaseUri(null);
Check(production.AbsoluteUri == WorkerApiConfiguration.ProductionBaseUrl + "/", "Production must be the default Worker.");

var staging = WorkerApiConfiguration.ResolveBaseUri("https://lunar-staging.example.workers.dev");
Check(staging.Host == "lunar-staging.example.workers.dev", "A workers.dev staging host must be accepted.");

Check(WorkerApiConfiguration.IsAllowedBaseUri(new Uri(WorkerApiConfiguration.ProductionBaseUrl)), "The official production Worker host must be accepted.");
Check(!WorkerApiConfiguration.IsAllowedBaseUri(new Uri("http://lunar-staging.example.workers.dev")), "HTTP must be rejected.");
Check(!WorkerApiConfiguration.IsAllowedBaseUri(new Uri("https://github.com")), "Unrelated hosts must be rejected.");
Check(!WorkerApiConfiguration.IsAllowedBaseUri(new Uri("https://workers.dev")), "The workers.dev root must be rejected.");
Check(!WorkerApiConfiguration.IsAllowedBaseUri(new Uri("https://lunar-staging.example.workers.dev/path")), "Base paths must be rejected.");

Console.WriteLine("Worker API configuration tests passed.");

var x64Package = new PackageInfo { Architectures = ["x86_64"] };
Check(PlatformCompatibilityRules.SupportsArchitecture(x64Package, ["x64"], System.Runtime.InteropServices.Architecture.X64),
    "Matching x64 package and platform declarations must be accepted.");
Check(!PlatformCompatibilityRules.SupportsArchitecture(x64Package, ["arm64"], System.Runtime.InteropServices.Architecture.Arm64),
    "An ARM64 platform declaration must not override an x64-only package.");
var armPackage = new PackageInfo { Architectures = ["aarch64"] };
Check(!PlatformCompatibilityRules.SupportsArchitecture(armPackage, ["x64"], System.Runtime.InteropServices.Architecture.Arm64),
    "An x64 platform declaration must not override an ARM64-only package.");
Check(PlatformCompatibilityRules.SupportsArchitecture(new PackageInfo(), [], System.Runtime.InteropServices.Architecture.X64),
    "Legacy packages without architecture metadata may default to x64.");
Check(!PlatformCompatibilityRules.SupportsArchitecture(new PackageInfo(), [], System.Runtime.InteropServices.Architecture.Arm64),
    "Legacy packages without architecture metadata must not be offered to ARM64.");


var legacyProductionCatalog = """
{
  "apps": [
    {
      "id": "timer",
      "name": "Timer",
      "developer": "Lunar",
      "category": "Utility",
      "version": "1.0.0",
      "shortDescription": "Timer di prova",
      "graphics": {
        "icon": "https://images.example.invalid/timer.png",
        "screenshots": ["not-a-url", "https://github.com/owner/repo/releases/download/v1/timer.png"]
      },
      "compatibility": { "windows": { "available": true }, "fedora": { "available": true } },
      "packages": {
        "windows": { "url": "https://github.com/owner/repo/releases/download/v1/timer.exe", "size": "", "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
        "rpm": { "url": "https://github.com/owner/repo/releases/download/v1/timer.rpm", "size": "unknown", "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
      },
      "features": "legacy-invalid-array",
      "requirements": null
    },
    { "id": "broken", "name": { "unexpected": true } },
    { "id": "good-app", "name": "Good App", "features": ["ok", 42, null] }
  ]
}
""";
var parsedLegacy = CatalogParser.Parse(legacyProductionCatalog);
Check(parsedLegacy.Apps.Count == 2, "A malformed app must not prevent later valid apps from loading.");
var timer = parsedLegacy.Apps.Single(app => app.Id == "timer");
Check(timer.Packages.Windows.Size == 0 && timer.Packages.Rpm.Size == 0, "Empty or non-numeric package sizes must be treated as unavailable.");
Check(timer.Packages.Windows.Url == "" && !timer.Compatibility.Windows.Available, "Untrusted GitHub package URLs must be rejected without crashing.");
Check(timer.Graphics.Icon == "" && timer.Graphics.Screenshots.Count == 0, "Invalid legacy image URLs must be discarded.");
Check(timer.Features.Count == 0 && timer.Requirements.Count == 0, "Malformed or missing arrays must become empty arrays.");
var good = parsedLegacy.Apps.Single(app => app.Id == "good-app");
Check(good.Features.SequenceEqual(new[] { "ok" }), "Invalid array elements must be skipped.");

foreach (var malformed in new[] { "", "   ", "{ \"apps\": [" })
{
    var rejected = false;
    try { _ = CatalogParser.Parse(malformed); }
    catch (System.Text.Json.JsonException) { rejected = true; }
    Check(rejected, "Empty or truncated catalog JSON must be rejected for cache fallback.");
}

Console.WriteLine("Tolerant catalog parsing tests passed.");

// Verify byte-range resume and the safe fallback when a proxy ignores Range.
var resumeBytes = System.Text.Encoding.UTF8.GetBytes("lunar-resume-test-package");
var resumeHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(resumeBytes)).ToLowerInvariant();
var resumeDirectory = Path.Combine(Path.GetTempPath(), "lunar-resume-test-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(resumeDirectory);
try
{
    var packageName = "resume-test.exe";
    var packageUrl = WorkerApiConfiguration.Endpoint("download/apps/resume-test/windows?sha256=" + resumeHash).ToString();
    var partialPath = Path.Combine(resumeDirectory, packageName + ".download");
    await File.WriteAllBytesAsync(partialPath, resumeBytes[..7]);
    await File.WriteAllTextAsync(partialPath + ".sha256", resumeHash);

    var rangeSeen = false;
    using (var handler = new DelegateHttpHandler((request, _) =>
    {
        rangeSeen = request.Headers.Range?.Ranges.SingleOrDefault()?.From == 7;
        var content = new ByteArrayContent(resumeBytes[7..]);
        content.Headers.ContentRange = new System.Net.Http.Headers.ContentRangeHeaderValue(7, resumeBytes.Length - 1, resumeBytes.Length);
        return Task.FromResult(new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.PartialContent) { Content = content });
    }))
    {
        var installer = new PackageInstaller(handler, resumeDirectory);
        var downloaded = await installer.DownloadAndVerifyAsync(new PackageInfo
        {
            Url = packageUrl, FileName = packageName, Size = resumeBytes.Length, Sha256 = resumeHash
        }, null);
        Check(rangeSeen, "Lunar must request the remaining bytes from the saved partial download.");
        Check((await File.ReadAllBytesAsync(downloaded)).SequenceEqual(resumeBytes), "Resumed download must reconstruct the exact verified package.");
        Check(!File.Exists(partialPath) && !File.Exists(partialPath + ".sha256"), "Completed resume must clean up temporary files.");
        File.Delete(downloaded); // Isolate the next scenario so it resumes the canonical filename.
    }

    await File.WriteAllBytesAsync(partialPath, resumeBytes[..5]);
    await File.WriteAllTextAsync(partialPath + ".sha256", resumeHash);
    var fullRequestSeen = false;
    using (var handler = new DelegateHttpHandler((request, _) =>
    {
        fullRequestSeen = request.Headers.Range is not null;
        return Task.FromResult(new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK)
        {
            Content = new ByteArrayContent(resumeBytes)
        });
    }))
    {
        var installer = new PackageInstaller(handler, resumeDirectory);
        var downloaded = await installer.DownloadAndVerifyAsync(new PackageInfo
        {
            Url = packageUrl, FileName = packageName, Size = resumeBytes.Length, Sha256 = resumeHash
        }, null);
        Check(fullRequestSeen, "The resume retry must include a Range header.");
        Check((await File.ReadAllBytesAsync(downloaded)).SequenceEqual(resumeBytes), "A server that ignores Range must restart safely instead of appending a duplicate body.");
        File.Delete(downloaded);
    }

    var stalePackageName = "stale-resume.exe";
    var stalePackageUrl = WorkerApiConfiguration.Endpoint("download/apps/stale-resume/windows?sha256=" + resumeHash).ToString();
    var stalePartialPath = Path.Combine(resumeDirectory, stalePackageName + ".download");
    await File.WriteAllBytesAsync(stalePartialPath, resumeBytes[..9]);
    await File.WriteAllTextAsync(stalePartialPath + ".sha256", resumeHash);
    var staleRangeSeen = false;
    using (var handler = new DelegateHttpHandler((request, _) =>
    {
        staleRangeSeen = request.Headers.Range?.Ranges.SingleOrDefault()?.From == 9;
        return Task.FromResult(new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.RequestedRangeNotSatisfiable));
    }))
    {
        var installer = new PackageInstaller(handler, resumeDirectory);
        var rejected = false;
        try
        {
            _ = await installer.DownloadAndVerifyAsync(new PackageInfo
            {
                Url = stalePackageUrl, FileName = stalePackageName, Size = resumeBytes.Length, Sha256 = resumeHash
            }, null);
        }
        catch (IOException) { rejected = true; }
        Check(staleRangeSeen && rejected, "A stale partial download must detect an HTTP 416 response.");
        Check(!File.Exists(stalePartialPath) && !File.Exists(stalePartialPath + ".sha256"), "An invalid 416 resume must delete stale partial and checksum files so the next attempt starts cleanly.");
    }
}
finally
{
    try { Directory.Delete(resumeDirectory, recursive: true); } catch { }
}

Console.WriteLine("Resumable package download tests passed.");

var serverErrorRejected = false;
try
{
    using var failedResponse = new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.InternalServerError)
    {
        Content = new System.Net.Http.StringContent("{\"apps\":[]}")
    };
    _ = await CatalogParser.ParseResponseAsync(failedResponse);
}
catch (System.Net.Http.HttpRequestException) { serverErrorRejected = true; }
Check(serverErrorRejected, "HTTP 500 must be surfaced for cache fallback.");

var emptyResponseRejected = false;
try
{
    using var emptyResponse = new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK)
    {
        Content = new System.Net.Http.StringContent("")
    };
    _ = await CatalogParser.ParseResponseAsync(emptyResponse);
}
catch (System.Text.Json.JsonException) { emptyResponseRejected = true; }
Check(emptyResponseRejected, "An empty HTTP response must be rejected for cache fallback.");

var timeoutRejected = false;
using (var okResponse = new System.Net.Http.HttpResponseMessage(System.Net.HttpStatusCode.OK)
{
    Content = new System.Net.Http.StringContent("{\"apps\":[]}")
})
using (var cancelled = new CancellationTokenSource())
{
    cancelled.Cancel();
    try { _ = await CatalogParser.ParseResponseAsync(okResponse, cancelled.Token); }
    catch (OperationCanceledException) { timeoutRejected = true; }
}
Check(timeoutRejected, "A cancelled/timeout catalog read must be surfaced for cache fallback.");

sealed class DelegateHttpHandler(
    Func<HttpRequestMessage, CancellationToken, Task<System.Net.Http.HttpResponseMessage>> send
) : HttpMessageHandler
{
    protected override async Task<System.Net.Http.HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        var response = await send(request, cancellationToken);
        response.RequestMessage ??= request;
        return response;
    }
}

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

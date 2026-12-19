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

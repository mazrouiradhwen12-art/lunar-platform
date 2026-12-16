using System.Diagnostics;

namespace Lunar;

internal static class Program
{
    private const string WebsiteUrl = "https://quiet-pine-4913.mazroui-radhwen12.workers.dev/?source=lunar-app";

    [STAThread]
    private static void Main()
    {
        Process.Start(new ProcessStartInfo
        {
            FileName = WebsiteUrl,
            UseShellExecute = true
        });
    }
}

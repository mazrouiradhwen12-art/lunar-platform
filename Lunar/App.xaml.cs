using System.Diagnostics;
using System.Windows;

namespace Lunar;

public partial class App : Application
{
    private const string WebsiteUrl = "https://quiet-pine-4913.mazroui-radhwen12.workers.dev/?source=lunar-app";

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = WebsiteUrl,
                UseShellExecute = true
            });
        }
        finally
        {
            Shutdown();
        }
    }
}
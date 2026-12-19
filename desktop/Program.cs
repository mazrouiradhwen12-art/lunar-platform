using Avalonia;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Themes.Fluent;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Threading;

namespace Lunar.Desktop;

internal static class Program
{
    [STAThread]
    public static void Main(string[] args)
    {
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            LunarLog.Write("Eccezione non gestita nel processo.", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            LunarLog.Write("Eccezione non osservata in un task.", e.Exception);
            e.SetObserved();
        };
        Dispatcher.UIThread.UnhandledException += (_, e) =>
        {
            LunarLog.Write("Eccezione non gestita nel thread UI.", e.Exception);
            e.Handled = true;
            ShowFatalError();
        };

        if (args.Length == 1 && args[0] == "--version")
        {
            var version = typeof(Program).Assembly.GetName().Version?.ToString(3) ?? "unknown";
            Console.WriteLine($"Lunar {version}");
            return;
        }

        try
        {
            BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);
        }
        catch (Exception ex)
        {
            LunarLog.Write("Errore fatale durante l'avvio di Lunar.", ex);
            Console.Error.WriteLine("Impossibile avviare Lunar. Log: " + LunarLog.LogPath);
        }
    }

    private static void ShowFatalError()
    {
        Dispatcher.UIThread.Post(() =>
        {
            var text = new TextBlock
            {
                Text = "Lunar ha incontrato un errore inatteso. I dettagli sono stati salvati nel log.",
                TextWrapping = Avalonia.Media.TextWrapping.Wrap
            };
            var close = new Button { Content = "Chiudi", HorizontalAlignment = HorizontalAlignment.Right };
            var dialog = new Window
            {
                Title = "Errore di Lunar",
                Width = 430,
                Height = 190,
                WindowStartupLocation = WindowStartupLocation.CenterOwner,
                Content = new StackPanel { Margin = new Avalonia.Thickness(20), Spacing = 18, Children = { text, close } }
            };
            close.Click += (_, _) => dialog.Close();
            var owner = (Application.Current?.ApplicationLifetime as IClassicDesktopStyleApplicationLifetime)?.MainWindow;
            if (owner is not null) dialog.Show(owner); else dialog.Show();
        });
    }

    public static AppBuilder BuildAvaloniaApp() =>
        AppBuilder.Configure<LunarDesktopApplication>()
            .UsePlatformDetect()
            .WithInterFont()
            .LogToTrace();
}

public sealed class LunarDesktopApplication : Application
{
    public override void Initialize() => Styles.Add(new FluentTheme());

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
            desktop.MainWindow = new MainWindow();
        base.OnFrameworkInitializationCompleted();
    }
}

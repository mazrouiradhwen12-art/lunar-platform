using Avalonia;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Themes.Fluent;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Threading;
using System.Diagnostics;
using System.Runtime.InteropServices;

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
            Console.Error.WriteLine(ex.ToString());
            ShowFatalStartupError(ex);
            Environment.ExitCode = 1;
        }
    }

    internal static void AttachDispatcherExceptionHandler()
    {
        // Access Dispatcher.UIThread only after Avalonia has initialized the
        // platform backend. Touching it before AppBuilder startup can leave
        // the dispatcher without a platform main loop on Linux.
        Dispatcher.UIThread.UnhandledException += (_, e) =>
        {
            LunarLog.Write("Eccezione non gestita nel thread UI.", e.Exception);
            e.Handled = true;
            ShowFatalError();
        };
    }

    private static void ShowFatalError()
    {
        Dispatcher.UIThread.Post(() =>
        {
            var text = new TextBlock
            {
                Text = "Lunar ha incontrato un errore inatteso. I dettagli sono stati salvati nel log:\n" + LunarLog.LogPath,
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

    private static void ShowFatalStartupError(Exception exception)
    {
        var message = "Lunar non è riuscito ad avviarsi.\n\n"
            + exception.ToString()
            + "\n\nLog diagnostico: " + LunarLog.LogPath;

        if (OperatingSystem.IsWindows())
        {
            try
            {
                _ = MessageBoxW(IntPtr.Zero, message, "Errore di avvio · Lunar", 0x10);
                return;
            }
            catch (Exception ex) { LunarLog.Write("Impossibile mostrare la finestra di errore Windows.", ex); }
        }
        else if (OperatingSystem.IsLinux())
        {
            if (TryShowLinuxError("kdialog", new[] { "--title", "Errore di avvio · Lunar", "--error", message }))
                return;
            if (TryShowLinuxError("zenity", new[] { "--error", "--title=Errore di avvio · Lunar", "--text=" + message }))
                return;
        }

        Console.Error.WriteLine(message);
    }

    private static bool TryShowLinuxError(string executable, IEnumerable<string> arguments)
    {
        try
        {
            var start = new ProcessStartInfo
            {
                FileName = executable,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            foreach (var argument in arguments)
                start.ArgumentList.Add(argument);

            using var process = Process.Start(start);
            if (process is null) return false;
            process.WaitForExit(15000);
            return true;
        }
        catch (Exception ex)
        {
            LunarLog.Write("Dialogo di errore non disponibile tramite " + executable + ".", ex);
            return false;
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "MessageBoxW", SetLastError = true)]
    private static extern int MessageBoxW(IntPtr windowHandle, string text, string caption, uint type);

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
        Program.AttachDispatcherExceptionHandler();
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
            desktop.MainWindow = new MainWindow();
        base.OnFrameworkInitializationCompleted();
    }
}

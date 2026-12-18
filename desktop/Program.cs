using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Themes.Fluent;
using System.Net.Http.Json;
using System.Runtime.InteropServices;

namespace Lunar.Desktop;
internal static class Program
{
    public static void Main(string[] args) => BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);
    public static AppBuilder BuildAvaloniaApp() => AppBuilder.Configure<App>().UsePlatformDetect().WithInterFont().LogToTrace();
}
public sealed class App : Application
{
    public override void Initialize() => Styles.Add(new FluentTheme());
    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is Avalonia.Controls.ApplicationLifetimes.IClassicDesktopStyleApplicationLifetime desktop)
            desktop.MainWindow = new MainWindow();
        base.OnFrameworkInitializationCompleted();
    }
}
public sealed class MainWindow : Window
{
    private const string CatalogUrl = "https://quiet-pine-4913.mazroui-radhwen12.workers.dev/api/catalog";
    private readonly StackPanel cards = new() { Spacing = 12 };
    private readonly TextBlock status = new() { Text = "Connessione al catalogo…", Foreground = Brush.Parse("#687385") };
    private readonly string os = RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? "Windows" : "Fedora / Nobara";
    public MainWindow()
    {
        Title = "Lunar Software Center"; Width = 1040; Height = 720; MinWidth = 720; MinHeight = 520;
        Background = Brush.Parse("#F7F8FA");
        var nav = new StackPanel { Width = 205, Background = Brush.Parse("#202A38"), Spacing = 14 };
        nav.Children.Add(new TextBlock { Text = "☾  L U N A R", FontSize = 21, FontWeight = FontWeight.Bold, Foreground = Brushes.White, Margin = new Thickness(18,22,10,24) });
        foreach (var item in new[] { "Home", "Software Store", "Categorie", "La mia libreria", "Download", "Aggiornamenti", "Preferiti", "Impostazioni" })
            nav.Children.Add(new Button { Content = item, HorizontalContentAlignment = HorizontalAlignment.Left, Background = Brushes.Transparent, Foreground = Brushes.White, Margin = new Thickness(10,0) });
        var content = new StackPanel { Spacing = 16, Margin = new Thickness(32) };
        content.Children.Add(new TextBlock { Text = "Software Store", FontSize = 30, FontWeight = FontWeight.Bold, Foreground = Brush.Parse("#20242B") });
        content.Children.Add(new TextBlock { Text = $"Sistema rilevato: {os}  ·  Preferenze salvate solo su questo PC", Foreground = Brush.Parse("#687385") });
        var search = new TextBox { Watermark = "Cerca applicazioni…", Height = 42 };
        content.Children.Add(search); content.Children.Add(status); content.Children.Add(cards);
        var root = new Grid { ColumnDefinitions = new ColumnDefinitions("205,*") };
        Grid.SetColumn(nav,0); Grid.SetColumn(content,1); root.Children.Add(nav); root.Children.Add(new ScrollViewer { Content = content });
        Content = root;
        Opened += async (_,_) => await LoadCatalog();
    }
    private async Task LoadCatalog()
    {
        try {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(12) };
            var data = await client.GetFromJsonAsync<Catalog>(CatalogUrl);
            cards.Children.Clear();
            foreach(var app in data?.Apps ?? []) {
                var panel = new Border { Background = Brushes.White, BorderBrush = Brush.Parse("#E5E8ED"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(14), Padding = new Thickness(18) };
                var stack = new StackPanel { Spacing = 8 };
                stack.Children.Add(new TextBlock { Text = app.Name, FontSize = 18, FontWeight = FontWeight.Bold, Foreground = Brush.Parse("#20242B") });
                stack.Children.Add(new TextBlock { Text = $"{app.Category} · v{app.Version}", Foreground = Brush.Parse("#687385") });
                stack.Children.Add(new TextBlock { Text = app.Description, TextWrapping = TextWrapping.Wrap, Foreground = Brush.Parse("#454D59") });
                var package = os == "Windows" ? app.Platforms?.Windows : app.Platforms?.Rpm;
                var install = new Button { Content = package is null ? "Non disponibile per questo sistema" : $"INSTALLA PER {os.ToUpperInvariant()}", IsEnabled = package is not null, HorizontalAlignment = HorizontalAlignment.Left };
                install.Click += async (_,_) => { if(package is null)return; var confirm = new Window { Title="Conferma installazione", Width=390, Height=180, WindowStartupLocation=WindowStartupLocation.CenterOwner, Content=new StackPanel { Margin=new Thickness(20), Spacing=12, Children={ new TextBlock { Text=$"Aprire il download di {app.Name}?" }, new Button { Content="Apri download", HorizontalAlignment=HorizontalAlignment.Right } } } }; await confirm.ShowDialog(this); };
                stack.Children.Add(install); panel.Child = stack; cards.Children.Add(panel);
            }
            status.Text = $"{cards.Children.Count} applicazioni caricate.";
        } catch { status.Text = "Catalogo offline o non ancora configurato. Riprova più tardi."; }
    }
}
public sealed class Catalog { public List<CatalogApp> Apps {get;set;}=[]; }
public sealed class CatalogApp { public string Name {get;set;}=""; public string Version {get;set;}=""; public string Category {get;set;}=""; public string Description {get;set;}=""; public Platforms? Platforms {get;set;} }
public sealed class Platforms { public Package? Windows {get;set;} public Package? Rpm {get;set;} }
public sealed class Package { public string Url {get;set;}=""; public string? Sha256 {get;set;} }

using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Media.Imaging;
using Avalonia.Interactivity;
using Avalonia.Threading;
using Lunar.Desktop.Services;
using System.Reflection;
using System.Diagnostics;
using Microsoft.Win32;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text.Json;

namespace Lunar.Desktop;

public sealed class MainWindow : Window
{
    private static readonly string CatalogUrl = WorkerApiConfiguration.Endpoint("api/catalog").ToString();
    private static readonly HttpClient CatalogHttp = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(15) };
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { PropertyNameCaseInsensitive = true };
    private readonly PackageInstaller _installer = new();
    private readonly LunarSelfUpdater _selfUpdater = new();
    private LunarSelfUpdate? _availableLunarUpdate;
    private bool _selfUpdateCheckRunning;
    private string _lastNotifiedLunarVersion = "";
    private readonly LocalState _state = new();
    private readonly List<LunarApp> _catalog = [];
    private readonly TextBlock _status = new() { Foreground = Brush.Parse(LunarDesignTokens.Muted), FontSize = 11 };
    private readonly TextBlock _pageTitle = new() { FontSize = 23, FontWeight = FontWeight.SemiBold, Foreground = Brush.Parse(LunarDesignTokens.Ink) };
    private readonly TextBlock _pageSubtitle = new() { FontSize = 11, Foreground = Brush.Parse(LunarDesignTokens.Muted) };
    private readonly StackPanel _pageBody = new() { Spacing = LunarDesignTokens.Space4 };
    private readonly Dictionary<string, Button> _navigationButtons = new(StringComparer.OrdinalIgnoreCase);
    private readonly ScrollViewer _pageScroll;
    private readonly string _configDirectory;
    private string _currentPage = "Home";
    private bool _catalogLoading;
    private DateTimeOffset? _catalogCacheSavedAt;
    private readonly DispatcherTimer _autoUpdateTimer = new() { Interval = TimeSpan.FromHours(6) };
    private readonly DispatcherTimer _catalogRefreshTimer = new() { Interval = TimeSpan.FromMinutes(5) };
    private bool _automaticUpdateCheckRunning;
    private readonly HashSet<string> _activeInstallations = new(StringComparer.OrdinalIgnoreCase);
    private string _lastNotifiedUpdateSignature = "";

    public MainWindow()
    {
        Title = "Lunar";
        Width = 1180;
        Height = 780;
        MinWidth = 860;
        MinHeight = 620;
        Background = Brushes.White;
        _configDirectory = GetConfigDirectory();
        LoadLocalState();
        LoadCatalogCache();

        var shell = new Grid { ColumnDefinitions = new ColumnDefinitions("196,*") };
        var sidebar = CreateSidebar();
        Grid.SetColumn(sidebar, 0);
        shell.Children.Add(sidebar);
        var main = new Grid { RowDefinitions = new RowDefinitions("Auto,*,Auto") };
        var header = new Border
        {
            Background = Brushes.White,
            BorderBrush = Brush.Parse("#ECEFF3"),
            BorderThickness = new Thickness(0, 0, 0, 1),
            Padding = new Thickness(30, 15),
            Child = CreateHeaderContent()
        };
        Grid.SetRow(header, 0);
        main.Children.Add(header);
        _pageScroll = new ScrollViewer { Content = _pageBody, Margin = new Thickness(28, 24) };
        Grid.SetRow(_pageScroll, 1);
        main.Children.Add(_pageScroll);
        var statusBar = new Border
        {
            BorderBrush = Brush.Parse(LunarDesignTokens.Line),
            BorderThickness = new Thickness(0, 1, 0, 0),
            Background = Brushes.White,
            Padding = new Thickness(28, 10),
            Child = _status
        };
        Grid.SetRow(statusBar, 2);
        main.Children.Add(statusBar);
        Grid.SetColumn(main, 1);
        shell.Children.Add(main);
        Content = shell;

        _autoUpdateTimer.Tick += async (_, _) => await CheckAutomaticUpdatesAsync(refreshCatalog: true);
        _catalogRefreshTimer.Tick += async (_, _) => await LoadCatalogAsync(force: true);
        Closed += (_, _) =>
        {
            _autoUpdateTimer.Stop();
            _catalogRefreshTimer.Stop();
        };
        Opened += async (_, _) =>
        {
            SetPage("Store");
            await LoadCatalogAsync();
            _catalogRefreshTimer.Start();
            ConfigureAutoUpdateTimer();
            if (_state.UpdateMode == "auto")
                await CheckAutomaticUpdatesAsync(refreshCatalog: false);
        };
    }

    private Control CreateSidebar()
    {
        var stack = new StackPanel
        {
            Spacing = 7,
            Margin = new Thickness(13, 20),
            VerticalAlignment = VerticalAlignment.Stretch
        };
        var brand = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Margin = new Thickness(8, 8, 8, 25),
            VerticalAlignment = VerticalAlignment.Center
        };
        brand.Children.Add(new Border
        {
            Width = 38,
            Height = 38,
            CornerRadius = new CornerRadius(12),
            Background = Brush.Parse("#F0F3F6"),
            Child = new TextBlock
            {
                Text = "☾",
                FontSize = 22,
                Foreground = Brush.Parse("#24364A"),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center
            }
        });
        var brandText = new StackPanel { Spacing = 2, VerticalAlignment = VerticalAlignment.Center };
        brandText.Children.Add(new TextBlock
        {
            Text = "Lunar",
            FontSize = 21,
            FontWeight = FontWeight.SemiBold,
            Foreground = Brush.Parse(LunarDesignTokens.Ink)
        });
        brandText.Children.Add(new TextBlock
        {
            Text = "SOFTWARE STORE",
            FontSize = 8,
            Foreground = Brush.Parse("#89939D"),
            LetterSpacing = 1.45
        });
        brand.Children.Add(brandText);
        stack.Children.Add(brand);
        AddNavigationButton(stack, "Store");
        AddNavigationButton(stack, "Libreria");
        AddNavigationButton(stack, "Aggiornamenti");
        stack.Children.Add(new Border
        {
            Height = 1,
            Background = Brush.Parse("#E8EBEF"),
            Margin = new Thickness(7, 16, 7, 13)
        });
        AddNavigationButton(stack, "Impostazioni");
        AddNavigationButton(stack, "Informazioni");
        var bottom = new StackPanel { Spacing = 5, Margin = new Thickness(9, 30, 8, 8) };
        bottom.Children.Add(new TextBlock { Text = HostName(), FontSize = 10, Foreground = Brush.Parse("#69747F") });
        bottom.Children.Add(new TextBlock { Text = RuntimeInformation.OSArchitecture.ToString(), FontSize = 9, Foreground = Brush.Parse("#89939D") });
        stack.Children.Add(bottom);
        return new Border
        {
            Background = Brushes.White,
            BorderBrush = Brush.Parse("#E6E9ED"),
            BorderThickness = new Thickness(0, 0, 1, 0),
            Child = stack
        };
    }

    private void AddNavigationButton(StackPanel stack, string page)
    {
        var button = new Button
        {
            Content = page,
            HorizontalContentAlignment = HorizontalAlignment.Left,
            Background = Brushes.Transparent,
            Foreground = Brush.Parse("#56616D"),
            Padding = new Thickness(13, 11),
            FontSize = 12,
            BorderThickness = new Thickness(0)
        };
        button.Click += (_, _) => SetPage(page);
        _navigationButtons[page] = button;
        stack.Children.Add(button);
    }

    private Button CreateSyncButton()
    {
        var button = new Button
        {
            Content = "↻  Sincronizza",
            Padding = new Thickness(14, 9),
            FontSize = 11,
            Background = Brush.Parse("#0071E3"),
            Foreground = Brushes.White,
            BorderBrush = Brush.Parse("#0071E3"),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(17, 9),
            FontWeight = FontWeight.SemiBold,
            VerticalAlignment = VerticalAlignment.Center
        };
        button.Click += async (_, _) => await LoadCatalogAsync(force: true);
        return button;
    }

    private Control CreateHeaderContent()
    {
        var grid = new Grid { ColumnDefinitions = new ColumnDefinitions("*,Auto") };
        var title = new StackPanel
        {
            Spacing = 3,
            VerticalAlignment = VerticalAlignment.Center
        };
        title.Children.Add(new TextBlock
        {
            Text = "LUNAR / SOFTWARE CENTER",
            FontSize = 8,
            FontWeight = FontWeight.Bold,
            Foreground = Brush.Parse("#929BA5"),
            LetterSpacing = 1.5
        });
        title.Children.Add(_pageTitle);
        title.Children.Add(_pageSubtitle);
        var sync = CreateSyncButton();
        Grid.SetColumn(sync, 1);
        grid.Children.Add(title);
        grid.Children.Add(sync);
        return grid;
    }

    private void SetPage(string page)
    {
        _currentPage = page;
        _pageTitle.Text = page switch
        {
            "Store" => "Store",
            "Libreria" => "La mia libreria",
            "Aggiornamenti" => "Aggiornamenti",
            "Impostazioni" => "Impostazioni",
            _ => "Informazioni"
        };
        _pageSubtitle.Text = page switch
        {
            "Store" => "Tutte le applicazioni pubblicate nel catalogo Lunar.",
            "Libreria" => "Installazioni e preferiti salvati su questo dispositivo.",
            "Aggiornamenti" => "Nuove versioni disponibili per le tue applicazioni.",
            "Impostazioni" => "Preferenze, sincronizzazione e informazioni di Lunar.",
            _ => "Versione e dettagli del client Lunar."
        };
        foreach (var item in _navigationButtons)
        {
            var active = string.Equals(item.Key, page, StringComparison.OrdinalIgnoreCase);
            item.Value.Background = active ? Brush.Parse("#EEF5FF") : Brushes.Transparent;
            item.Value.Foreground = active ? Brush.Parse("#006BCE") : Brush.Parse("#56616D");
        }
        _pageBody.Children.Clear();
        switch (page)
        {
            case "Store": BuildStore(); break;
            case "Libreria": BuildLibrary(); break;
            case "Aggiornamenti": BuildUpdates(); break;
            case "Impostazioni": BuildSettings(); break;
            default: BuildAbout(); break;
        }
    }

    private void BuildStore()
    {
        var search = new TextBox
        {
            Watermark = "Cerca app, categoria o sviluppatore…",
            Height = 42,
            FontSize = 12,
            MinWidth = 280,
            VerticalContentAlignment = VerticalAlignment.Center
        };

        _pageBody.Children.Add(CreateStoreHero(search));
        _pageBody.Children.Add(Eyebrow("IL CATALOGO"));
        _pageBody.Children.Add(Heading("Esplora le applicazioni", 22));
        _pageBody.Children.Add(Body("Cerca per nome, categoria o sviluppatore e controlla la compatibilità con il tuo sistema."));
        var categories = new ComboBox
        {
            ItemsSource = new[] { "Tutte le categorie" }
                .Concat(_catalog.Select(app => app.Category)
                    .Where(value => !string.IsNullOrWhiteSpace(value))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .OrderBy(value => value, StringComparer.OrdinalIgnoreCase))
                .ToList(),
            SelectedIndex = 0,
            MinWidth = 175,
            Height = 42,
            FontSize = 11
        };

        var toolbar = new StackPanel { Orientation = Orientation.Horizontal, Spacing = LunarDesignTokens.Space3 };
        toolbar.Children.Add(new Border
        {
            Background = Brushes.White,
            BorderBrush = Brush.Parse("#E5E9EC"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(LunarDesignTokens.RadiusControl),
            Padding = new Thickness(10, 2),
            Child = search
        });
        toolbar.Children.Add(categories);
        _pageBody.Children.Add(toolbar);

        var count = Label("", 10, "#7B858E");
        _pageBody.Children.Add(count);
        var results = new WrapPanel { Orientation = Orientation.Horizontal };
        _pageBody.Children.Add(results);

        void RefreshResults()
        {
            results.Children.Clear();
            var query = (search.Text ?? "").Trim();
            var category = categories.SelectedItem?.ToString();
            var shown = _catalog
                .Where(app =>
                    (string.IsNullOrWhiteSpace(query)
                        || string.Join(" ", app.Name, app.Category, app.Developer,
                            app.ShortDescription, app.Subtitle, app.Description)
                            .Contains(query, StringComparison.OrdinalIgnoreCase))
                    && (string.IsNullOrEmpty(category)
                        || category == "Tutte le categorie"
                        || string.Equals(app.Category, category, StringComparison.OrdinalIgnoreCase)))
                .OrderBy(app => app.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            count.Text = shown.Count == 1 ? "1 applicazione" : shown.Count + " applicazioni";
            foreach (var app in shown)
                results.Children.Add(CreateAppCard(app));

            if (shown.Count == 0)
            {
                var message = _catalog.Count == 0
                    ? "Non ci sono ancora applicazioni pubblicate. Quando ne aggiungi una dal sito Lunar, apparirà qui alla prossima sincronizzazione."
                    : "Nessuna app trovata. Prova con un altro nome o categoria.";
                results.Children.Add(new Border
                {
                    Background = Brushes.White,
                    BorderBrush = Brush.Parse("#E8ECEF"),
                    BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(LunarDesignTokens.RadiusControl),
                    Padding = new Thickness(20),
                    Child = Body(message)
                });
            }
        }

        search.TextChanged += (_, _) => RefreshResults();
        categories.SelectionChanged += (_, _) => RefreshResults();
        RefreshResults();
    }

    private Control CreateStoreHero(TextBox search)
    {
        var copy = new StackPanel { Spacing = 11, VerticalAlignment = VerticalAlignment.Center };
        copy.Children.Add(new TextBlock
        {
            Text = "LUNAR · SOFTWARE STORE",
            FontSize = 9,
            FontWeight = FontWeight.Bold,
            Foreground = Brush.Parse("#B8C9DC"),
            LetterSpacing = 1.7
        });
        copy.Children.Add(new TextBlock
        {
            Text = "Scopri qualcosa di nuovo.",
            FontSize = 29,
            FontWeight = FontWeight.Bold,
            Foreground = Brushes.White,
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 390
        });
        copy.Children.Add(new TextBlock
        {
            Text = "App utili per creare, lavorare e divertirti. Tutto quello che ti serve, in un catalogo pensato per il tuo computer.",
            FontSize = 12,
            Foreground = Brush.Parse("#D9E3EE"),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 390
        });

        var explore = new Button
        {
            Content = "Esplora il catalogo  →",
            Background = Brushes.White,
            Foreground = Brush.Parse("#20344A"),
            BorderBrush = Brushes.White,
            BorderThickness = new Thickness(1),
            Padding = new Thickness(15, 9),
            FontSize = 11,
            FontWeight = FontWeight.SemiBold,
            HorizontalAlignment = HorizontalAlignment.Left
        };
        explore.Click += (_, _) => search.Focus();
        copy.Children.Add(explore);
        copy.Children.Add(new TextBlock
        {
            Text = _catalog.Count == 1
                ? "1 applicazione pubblicata nel catalogo"
                : _catalog.Count + " applicazioni pubblicate nel catalogo",
            FontSize = 10,
            Foreground = Brush.Parse("#B8C9DC")
        });

        var featured = new StackPanel
        {
            Spacing = 9,
            Width = 300,
            VerticalAlignment = VerticalAlignment.Center
        };
        featured.Children.Add(new TextBlock
        {
            Text = "IN PRIMO PIANO",
            FontSize = 8,
            FontWeight = FontWeight.Bold,
            Foreground = Brush.Parse("#C4D2E0"),
            LetterSpacing = 1.5,
            Margin = new Thickness(2, 0, 0, 2)
        });

        var featuredApps = _catalog.Take(3).ToList();
        if (featuredApps.Count == 0)
        {
            var emptyIcon = new Border
            {
                Width = 44,
                Height = 44,
                CornerRadius = new CornerRadius(13),
                Background = Brush.Parse("#40556D"),
                Child = new TextBlock
                {
                    Text = "☾",
                    FontSize = 24,
                    Foreground = Brushes.White,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                }
            };
            var emptyCopy = new StackPanel { Spacing = 4, VerticalAlignment = VerticalAlignment.Center };
            emptyCopy.Children.Add(new TextBlock
            {
                Text = "Le tue prossime app preferite",
                FontSize = 11,
                FontWeight = FontWeight.SemiBold,
                Foreground = Brushes.White
            });
            emptyCopy.Children.Add(new TextBlock
            {
                Text = "Le app pubblicate appariranno qui automaticamente.",
                FontSize = 9,
                Foreground = Brush.Parse("#D2DDE8"),
                TextWrapping = TextWrapping.Wrap
            });
            var emptyGrid = new Grid { ColumnDefinitions = new ColumnDefinitions("50,*") };
            emptyGrid.Children.Add(emptyIcon);
            Grid.SetColumn(emptyCopy, 1);
            emptyGrid.Children.Add(emptyCopy);
            featured.Children.Add(new Border
            {
                Background = Brush.Parse("#30455D"),
                BorderBrush = Brush.Parse("#50657D"),
                BorderThickness = new Thickness(1),
                CornerRadius = new CornerRadius(12),
                Padding = new Thickness(11),
                Child = emptyGrid
            });
        }
        else
        {
            foreach (var app in featuredApps)
            {
                var initial = string.IsNullOrWhiteSpace(app.Name) ? "L" : app.Name[..1].ToUpperInvariant();
                var icon = new Border
                {
                    Width = 42,
                    Height = 42,
                    CornerRadius = new CornerRadius(12),
                    Background = Brush.Parse("#F3F6FA"),
                    ClipToBounds = true,
                    Child = new TextBlock
                    {
                        Text = initial,
                        FontSize = 16,
                        FontWeight = FontWeight.SemiBold,
                        Foreground = Brush.Parse("#43566B"),
                        HorizontalAlignment = HorizontalAlignment.Center,
                        VerticalAlignment = VerticalAlignment.Center
                    }
                };
                _ = LoadRemoteImageIntoAsync(icon, app.Graphics.Icon);

                var appCopy = new StackPanel { Spacing = 3, VerticalAlignment = VerticalAlignment.Center };
                appCopy.Children.Add(new TextBlock
                {
                    Text = app.Name,
                    FontSize = 11,
                    FontWeight = FontWeight.SemiBold,
                    Foreground = Brushes.White,
                    TextTrimming = TextTrimming.CharacterEllipsis
                });
                appCopy.Children.Add(new TextBlock
                {
                    Text = string.IsNullOrWhiteSpace(app.Category) ? "Software" : app.Category,
                    FontSize = 9,
                    Foreground = Brush.Parse("#D2DDE8"),
                    TextTrimming = TextTrimming.CharacterEllipsis
                });

                var tileGrid = new Grid { ColumnDefinitions = new ColumnDefinitions("50,*") };
                tileGrid.Children.Add(icon);
                Grid.SetColumn(appCopy, 1);
                tileGrid.Children.Add(appCopy);
                featured.Children.Add(new Border
                {
                    Background = Brush.Parse("#30455D"),
                    BorderBrush = Brush.Parse("#50657D"),
                    BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(12),
                    Padding = new Thickness(10),
                    Child = tileGrid
                });
            }
        }

        var bannerLayout = new Grid { ColumnDefinitions = new ColumnDefinitions("*,300") };
        bannerLayout.Children.Add(copy);
        Grid.SetColumn(featured, 1);
        bannerLayout.Children.Add(featured);
        return new Border
        {
            Background = Brush.Parse("#1F3045"),
            BorderBrush = Brush.Parse("#314A65"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(18),
            Padding = new Thickness(25, 23),
            Child = bannerLayout
        };
    }

    private void BuildLibrary()
    {
        var installed = _catalog
            .Where(app => _state.InstalledVersions.ContainsKey(app.Id))
            .OrderBy(app => app.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var favorites = _catalog
            .Where(app => _state.Favorites.Contains(app.Id))
            .OrderBy(app => app.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
        _pageBody.Children.Add(Heading("Installate", 18));
        foreach (var app in installed)
            _pageBody.Children.Add(CreateAppCard(app, "Installata · versione " + _state.InstalledVersions[app.Id]));
        if (installed.Count == 0)
            _pageBody.Children.Add(Body("Le applicazioni installate tramite Lunar appariranno qui."));
        _pageBody.Children.Add(Heading("Preferite", 18));
        foreach (var app in favorites)
            _pageBody.Children.Add(CreateAppCard(app, "Preferita"));
        if (favorites.Count == 0)
            _pageBody.Children.Add(Body("Puoi salvare un'app con il simbolo del cuore nella sua scheda."));
    }

    private void BuildUpdates()
    {
        _pageBody.Children.Add(Body("Le versioni vengono confrontate con quelle registrate nella libreria locale. L'installazione richiede sempre conferma."));
        var updates = _catalog
            .Where(app => _state.InstalledVersions.TryGetValue(app.Id, out var installed)
                && !string.Equals(installed, app.Version, StringComparison.OrdinalIgnoreCase))
            .OrderBy(app => app.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
        foreach (var app in updates)
            _pageBody.Children.Add(CreateAppCard(app,
                "Nuova versione " + app.Version + " · Installata " + _state.InstalledVersions[app.Id]));
        if (updates.Count == 0)
            _pageBody.Children.Add(Body("Non ci sono aggiornamenti disponibili."));
        _pageBody.Children.Add(AsyncButton("Controlla aggiornamenti", async () =>
        {
            await LoadCatalogAsync(force: true);
            SetPage("Aggiornamenti");
        }, "#26313D"));
    }

    private void BuildSettings()
    {
        _pageBody.Children.Add(Heading("Preferenze", 20));
        var platform = new ComboBox
        {
            ItemsSource = new[] { "Automatico (sistema rilevato)", "Windows", "Fedora / Nobara" },
            SelectedIndex = _state.OsPreference switch { "windows" => 1, "linux" => 2, _ => 0 },
            MinWidth = 260
        };
        platform.SelectionChanged += (_, _) =>
        {
            _state.OsPreference = platform.SelectedIndex switch { 1 => "windows", 2 => "linux", _ => "auto" };
            SaveLocalState();
            _status.Text = "Preferenza del sistema aggiornata.";
        };
        _pageBody.Children.Add(SettingRow("Sistema preferito", "Puoi cambiare piattaforma anche per una singola applicazione.", platform));

        var updates = new ComboBox
        {
            ItemsSource = new[] { "Manuale", "Automatico (notifiche e conferma)" },
            SelectedIndex = _state.UpdateMode == "auto" ? 1 : 0,
            MinWidth = 260
        };
        updates.SelectionChanged += (_, _) =>
        {
            _state.UpdateMode = updates.SelectedIndex == 1 ? "auto" : "manual";
            SaveLocalState();
            ConfigureAutoUpdateTimer();
            _status.Text = "Preferenza aggiornamenti salvata. I controlli automatici avvengono ogni 6 ore mentre Lunar è aperto; l'installazione richiede conferma.";
            if (_state.UpdateMode == "auto")
                _ = CheckAutomaticUpdatesAsync(refreshCatalog: true);
        };
        _pageBody.Children.Add(SettingRow("Aggiornamenti", "La modalità automatica controlla e notifica; l'installazione richiede la tua conferma.", updates));
        _pageBody.Children.Add(Heading("Servizio Lunar", 20));
        _pageBody.Children.Add(Body("Worker API: " + WorkerApiConfiguration.DisplayBaseUrl + " · configurabile tramite la variabile d’ambiente LUNAR_API_BASE."));
        _pageBody.Children.Add(Heading("Dati locali", 20));
        _pageBody.Children.Add(Body("Preferiti, cronologia, piattaforma preferita e versioni registrate vengono memorizzati in " + _configDirectory));
        _pageBody.Children.Add(ActionButton("Apri cartella dati", () =>
        {
            Directory.CreateDirectory(_configDirectory);
            Process.Start(new ProcessStartInfo { FileName = _configDirectory, UseShellExecute = true });
        }, "#26313D"));
    }

    private void BuildAbout()
    {
        _pageBody.Children.Add(Heading("Informazioni di Lunar", 21));
        _pageBody.Children.Add(SettingRow("Versione", LunarSelfUpdater.CurrentVersion.ToString(3)));
        _pageBody.Children.Add(AsyncButton("Controlla aggiornamenti Lunar", async () =>
        {
            await CheckLunarSelfUpdateAsync(showNotification: false);
            SetPage("Informazioni");
        }, "#26313D"));
        if (_availableLunarUpdate is not null)
        {
            _pageBody.Children.Add(Body("È disponibile Lunar " + _availableLunarUpdate.ReleaseTag + ". Il pacchetto verrà verificato con SHA-256 prima dell'avvio."));
            _pageBody.Children.Add(AsyncButton("Aggiorna Lunar", InstallLunarUpdateAsync, "#167B49"));
        }
        _pageBody.Children.Add(SettingRow("Sistema operativo", HostName()));
        _pageBody.Children.Add(SettingRow("Versione sistema", Environment.OSVersion.VersionString));
        _pageBody.Children.Add(SettingRow("Architettura", RuntimeInformation.OSArchitecture.ToString()));
        _pageBody.Children.Add(SettingRow("Runtime", RuntimeInformation.FrameworkDescription));
        _pageBody.Children.Add(SettingRow("Catalogo", WorkerApiConfiguration.DisplayBaseUrl));
        _pageBody.Children.Add(Body("Lunar non esegue monitoraggio CPU/GPU, non mantiene servizi in background e non richiede un account."));
        _pageBody.Children.Add(AsyncButton("Copia diagnostica", CopyDiagnosticsAsync, "#26313D"));
        _pageBody.Children.Add(Heading("Disinstallazione", 18));
        _pageBody.Children.Add(Body(OperatingSystem.IsWindows()
            ? "Per rimuovere Lunar, usa Impostazioni di Windows → App installate. I dati personali restano nella cartella utente."
            : "Per rimuovere Lunar, usa il gestore software della distribuzione. I dati personali restano nella cartella utente."));
    }

    private Control CreateAppCard(LunarApp app, string? extra = null)
    {
        var content = new StackPanel { Spacing = LunarDesignTokens.Space3 };
        var identity = new Grid { ColumnDefinitions = new ColumnDefinitions("56,*") };

        var initial = string.IsNullOrWhiteSpace(app.Name) ? "L" : app.Name[..1].ToUpperInvariant();
        var iconContainer = new Border
        {
            Width = 48,
            Height = 48,
            CornerRadius = new CornerRadius(13),
            Background = Brush.Parse(LunarDesignTokens.SurfaceSoft),
            ClipToBounds = true,
            Child = new TextBlock
            {
                Text = initial,
                FontSize = 18,
                FontWeight = FontWeight.SemiBold,
                Foreground = Brush.Parse("#53645C"),
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center
            }
        };
        identity.Children.Add(iconContainer);
        _ = LoadRemoteImageIntoAsync(iconContainer, app.Graphics.Icon);

        var titleStack = new StackPanel
        {
            Spacing = 4,
            VerticalAlignment = VerticalAlignment.Center
        };
        titleStack.Children.Add(Heading(app.Name, 15));
        titleStack.Children.Add(Label(string.Join(" · ", new[]
        {
            app.Category,
            app.Developer,
            string.IsNullOrWhiteSpace(app.Version) ? "" : "v" + app.Version
        }.Where(value => !string.IsNullOrWhiteSpace(value))), 10, "#7B858E"));
        Grid.SetColumn(titleStack, 1);
        identity.Children.Add(titleStack);
        content.Children.Add(identity);

        if (!string.IsNullOrWhiteSpace(extra))
            content.Children.Add(Label(extra, 10, "#23744D"));

        var description = !string.IsNullOrWhiteSpace(app.ShortDescription)
            ? app.ShortDescription
            : !string.IsNullOrWhiteSpace(app.Subtitle) ? app.Subtitle : app.Description;
        if (!string.IsNullOrWhiteSpace(description))
            content.Children.Add(Body(description));

        var platform = EffectivePlatform(app);
        var package = GetPackage(app, platform);
        var valid = package is not null && ValidPackage(package, platform == "windows" ? "windows" : "rpm");
        var platformName = platform == "windows" ? "Windows" : "Fedora / Nobara";
        var availability = new Border
        {
            Background = Brush.Parse(valid ? "#EFF7F1" : "#F5F2F2"),
            CornerRadius = new CornerRadius(LunarDesignTokens.RadiusControl),
            Padding = new Thickness(9, 6),
            HorizontalAlignment = HorizontalAlignment.Left,
            Child = Label(
                valid ? "Disponibile · " + platformName : "Non disponibile per questo sistema",
                10,
                valid ? "#28764D" : "#946B70")
        };
        content.Children.Add(availability);

        var actions = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 7
        };
        var installLabel = package is null ? "NON DISPONIBILE"
            : !valid ? "PACCHETTO DA VERIFICARE"
            : "INSTALLA PER " + (platform == "windows" ? "WINDOWS" : "FEDORA / NOBARA");
        var install = AsyncButton(installLabel, () => InstallAppAsync(app),
            valid ? "#0071E3" : "#92999D", valid);
        install.MinWidth = 190;
        actions.Children.Add(install);
        actions.Children.Add(ActionButton("Dettagli", () => OpenDetails(app), "#F1F4F5", true, "#35413B"));
        actions.Children.Add(ActionButton(_state.Favorites.Contains(app.Id) ? "♥" : "♡", () =>
        {
            if (_state.Favorites.Contains(app.Id)) _state.Favorites.Remove(app.Id);
            else _state.Favorites.Add(app.Id);
            SaveLocalState();
            SetPage(_currentPage);
        }, "#F1F4F5", true, "#35413B"));
        content.Children.Add(actions);

        var other = new Button
        {
            Content = "Non è il tuo sistema?",
            Background = Brushes.Transparent,
            Foreground = Brush.Parse(LunarDesignTokens.Danger),
            Padding = new Thickness(0, 3),
            HorizontalAlignment = HorizontalAlignment.Left,
            FontSize = 10,
            BorderThickness = new Thickness(0)
        };
        other.Click += async (_, _) => await ChoosePlatformAsync(app);
        content.Children.Add(other);

        return new Border
        {
            Width = 360,
            Margin = new Thickness(0, 0, 12, 12),
            Background = Brushes.White,
            BorderBrush = Brush.Parse(LunarDesignTokens.Line),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(LunarDesignTokens.RadiusCard),
            Padding = new Thickness(15),
            Child = content
        };
    }

    private async void OpenDetails(LunarApp app)
    {
        var stack = new StackPanel { Spacing = 12, Margin = new Thickness(22) };
        var banner = await LoadRemoteImageAsync(
            string.IsNullOrWhiteSpace(app.Graphics.Banner) ? app.Graphics.Cover : app.Graphics.Banner,
            500, 140);
        if (banner is not null) stack.Children.Add(banner);
        stack.Children.Add(Heading(app.Name, 23));
        stack.Children.Add(Label(string.Join(" · ", new[] { app.Developer, app.Category, app.Version }.Where(x => !string.IsNullOrWhiteSpace(x))), 10, "#687385"));
        stack.Children.Add(Body(app.Description));
        AddDetailList(stack, "Funzionalità", app.Features);
        AddDetailList(stack, "Requisiti", app.Requirements);
        if (!string.IsNullOrWhiteSpace(app.Guides.Windows.Instructions)) { stack.Children.Add(Heading("Guida Windows", 14)); stack.Children.Add(Body(app.Guides.Windows.Instructions)); }
        if (!string.IsNullOrWhiteSpace(app.Guides.Wine.Instructions)) { stack.Children.Add(Heading("Guida Wine", 14)); stack.Children.Add(Body(app.Guides.Wine.Instructions)); }
        if (!string.IsNullOrWhiteSpace(app.Guides.LinuxGui.Instructions)) { stack.Children.Add(Heading("Guida Linux", 14)); stack.Children.Add(Body(app.Guides.LinuxGui.Instructions)); }
        stack.Children.Add(Heading("Compatibilità", 14));
        AddDetailList(stack, "Piattaforme supportate", new[]
        {
            "Windows: " + AvailabilityText(app.Compatibility.Windows),
            "Fedora: " + AvailabilityText(app.Compatibility.Fedora),
            "Nobara: " + AvailabilityText(app.Compatibility.Nobara)
        });
        var packageRows = new[]
        {
            ("Windows", app.Packages.Windows),
            ("RPM", app.Packages.Rpm)
        }.Where(x => !string.IsNullOrWhiteSpace(x.Item2.FileName)).ToList();
        if (packageRows.Count > 0)
        {
            stack.Children.Add(Heading("Pacchetti", 14));
            foreach (var (label, package) in packageRows)
                stack.Children.Add(Body(label + ": " + package.FileName + (package.Size > 0 ? " · " + FormatBytes(package.Size) : "")));
        }
        if (app.Guides.Troubleshooting.Count > 0)
        {
            stack.Children.Add(Heading("Problemi comuni", 14));
            foreach (var issue in app.Guides.Troubleshooting)
            {
                if (!string.IsNullOrWhiteSpace(issue.Problem)) stack.Children.Add(Body("Problema: " + issue.Problem));
                if (!string.IsNullOrWhiteSpace(issue.Solution)) stack.Children.Add(Body("Soluzione: " + issue.Solution));
            }
        }
        AddDetailList(stack, "Cronologia versioni", app.Changelog);
        foreach (var screenshotUrl in app.Graphics.Screenshots.Take(6))
        {
            var screenshot = await LoadRemoteImageAsync(screenshotUrl, 420, 160);
            if (screenshot is not null) stack.Children.Add(screenshot);
        }
        if (app.Guides.Terminal.Commands.Count > 0)
        {
            stack.Children.Add(Heading("Comandi terminale", 14));
            var commands = new TextBox { Text = string.Join(Environment.NewLine, app.Guides.Terminal.Commands), IsReadOnly = true, AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = 70 };
            stack.Children.Add(commands);
            stack.Children.Add(ActionButton("Apri guida completa sul sito", () => Process.Start(new ProcessStartInfo { FileName = WorkerApiConfiguration.BaseUri + "#installazione", UseShellExecute = true }), "#26313D"));
        }
        stack.Children.Add(AsyncButton("Installa", () => InstallAppAsync(app), "#0071E3"));
        var detail = new Window
        {
            Title = app.Name,
            Width = 560,
            Height = 650,
            MinWidth = 420,
            MinHeight = 400,
            Background = Brushes.White,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Content = new ScrollViewer { Content = stack }
        };
        await detail.ShowDialog(this);
    }

    private static string AvailabilityText(PlatformCompatibility compatibility)
    {
        if (!compatibility.Available) return "non disponibile";
        var details = new List<string>();
        if (!string.IsNullOrWhiteSpace(compatibility.MinimumVersion)) details.Add("min. " + compatibility.MinimumVersion);
        if (compatibility.Architectures.Count > 0) details.Add(string.Join(", ", compatibility.Architectures));
        return "disponibile" + (details.Count > 0 ? " · " + string.Join(" · ", details) : "");
    }

    private static async Task LoadRemoteImageIntoAsync(Border target, string url)
    {
        if (!WorkerApiConfiguration.IsMediaUrl(url)) return;
        try
        {
            using var response = await CatalogHttp.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
            if (!response.IsSuccessStatusCode || (response.Content.Headers.ContentLength is long length && length > 5_000_000)) return;
            await using var stream = await response.Content.ReadAsStreamAsync();
            var bitmap = new Bitmap(stream);
            target.Child = new Image { Source = bitmap, Stretch = Stretch.UniformToFill };
        }
        catch { }
    }

    private static async Task<Image?> LoadRemoteImageAsync(string url, double width, double height)
    {
        if (!WorkerApiConfiguration.IsMediaUrl(url)) return null;
        try
        {
            using var response = await CatalogHttp.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
            if (!response.IsSuccessStatusCode || (response.Content.Headers.ContentLength is long length && length > 5_000_000)) return null;
            await using var stream = await response.Content.ReadAsStreamAsync();
            var bitmap = new Bitmap(stream);
            return new Image
            {
                Source = bitmap,
                Width = width,
                Height = height,
                Stretch = Stretch.UniformToFill
            };
        }
        catch { return null; }
    }

    private static void AddDetailList(StackPanel stack, string title, IReadOnlyList<string> values)
    {
        if (values.Count == 0) return;
        stack.Children.Add(Heading(title, 14));
        foreach (var value in values) stack.Children.Add(Body("• " + value));
    }

    private async Task ChoosePlatformAsync(LunarApp app)
    {
        var choices = new ComboBox { ItemsSource = new[] { "Windows", "Fedora / Nobara" }, SelectedIndex = GetAppPreference(app) == "windows" ? 0 : 1, MinWidth = 230 };
        var scope = new ComboBox { ItemsSource = new[] { "Solo per questa applicazione", "Ricorda per sempre" }, SelectedIndex = 0, MinWidth = 230 };
        var info = Body("");
        void UpdateInfo()
        {
            var key = choices.SelectedIndex == 0 ? "windows" : "linux";
            var pkg = GetPackage(app, key);
            info.Text = pkg is null
                ? "Questa applicazione non ha un pacchetto pubblicato per il sistema selezionato. Nessun download verrà proposto."
                : !ValidPackage(pkg, key == "windows" ? "windows" : "rpm")
                    ? "Il pacchetto è elencato ma non ha nome file o SHA-256 valido. Lunar non lo installerà."
                    : "Pacchetto verificato nel catalogo: " + pkg.FileName + ". Il checksum verrà ricontrollato dopo il download.";
        }
        choices.SelectionChanged += (_, _) => UpdateInfo();
        UpdateInfo();
        var panel = new StackPanel { Margin = new Thickness(22), Spacing = 12 };
        panel.Children.Add(Heading("Non è il tuo sistema?", 21));
        panel.Children.Add(Body("Scegli quale piattaforma utilizzare per questa applicazione."));
        panel.Children.Add(Label("Sistema operativo", 11, "#4D5863"));
        panel.Children.Add(choices);
        panel.Children.Add(Label("Memorizza la scelta", 11, "#4D5863"));
        panel.Children.Add(scope);
        panel.Children.Add(info);
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Spacing = 8 };
        var cancel = new Button { Content = "Annulla" };
        var confirm = new Button { Content = "Conferma", Background = Brush.Parse("#26313D"), Foreground = Brushes.White };
        buttons.Children.Add(cancel); buttons.Children.Add(confirm); panel.Children.Add(buttons);
        var dialog = new Window { Title = "Preferenza sistema", Width = 430, Height = 380, MinWidth = 380, WindowStartupLocation = WindowStartupLocation.CenterOwner, Background = Brushes.White, Content = panel };
        cancel.Click += (_, _) => dialog.Close();
        confirm.Click += (_, _) =>
        {
            var selected = choices.SelectedIndex == 0 ? "windows" : "linux";
            if (scope.SelectedIndex == 1) _state.OsPreference = selected;
            else _state.AppPreferences[app.Id] = selected;
            SaveLocalState();
            dialog.Close();
            SetPage(_currentPage);
            _status.Text = "Preferenza sistema aggiornata.";
        };
        await dialog.ShowDialog(this);
    }

    private async Task InstallAppAsync(LunarApp app)
    {
        if (!_activeInstallations.Add(app.Id))
        {
            await ShowMessageAsync("Operazione già in corso", "Lunar sta già scaricando o installando questa applicazione. Attendi che termini prima di riprovare.");
            return;
        }

        try
        {
            var platform = EffectivePlatform(app);
            if (platform == "linux" && (!OperatingSystem.IsLinux() || !IsFedoraOrNobara()))
            {
                await ShowMessageAsync("Sistema non compatibile", OperatingSystem.IsLinux()
                    ? "L'installazione RPM automatica è supportata soltanto su Fedora e Nobara. Nessun comando di sistema verrà eseguito."
                    : "Un pacchetto RPM può essere installato soltanto su Fedora o Nobara. Usa Lunar sul sistema di destinazione.");
                return;
            }

            var package = GetPackage(app, platform);
            if (package is null)
            {
                await ShowMessageAsync("Pacchetto non disponibile", "Il catalogo non contiene un pacchetto per la piattaforma selezionata.");
                return;
            }
            if (!ValidPackage(package, platform == "windows" ? "windows" : "rpm"))
            {
                await ShowMessageAsync("Pacchetto non verificabile", "Manca un URL HTTPS, un nome file o un checksum SHA-256 valido. L'installazione è bloccata.");
                return;
            }

            var confirmText = "Lunar scaricherà " + package.FileName + ", verificherà il checksum SHA-256 e poi avvierà " +
                (platform == "windows" ? (OperatingSystem.IsLinux() ? "il setup Windows tramite Wine, se disponibile." : "il setup Windows.") : "l'installazione RPM tramite il gestore pacchetti.");
            if (!await ConfirmAsync("Conferma installazione", confirmText)) return;

            var progressBar = new ProgressBar { Minimum = 0, Maximum = 100, Value = 0, Height = 14 };
            var progressLabel = Body("Preparazione del download…");
            var progressWindow = new Window
            {
                Title = "Lunar · " + app.Name,
                Width = 430,
                Height = 170,
                MinWidth = 380,
                CanResize = false,
                ShowInTaskbar = false,
                WindowStartupLocation = WindowStartupLocation.CenterOwner,
                Background = Brushes.White,
                Content = new StackPanel
                {
                    Margin = new Thickness(22),
                    Spacing = 13,
                    Children =
                    {
                        Heading("Download e verifica", 19),
                        progressLabel,
                        progressBar,
                        Label("Il file verrà avviato soltanto dopo il controllo SHA-256.", 10, "#687385")
                    }
                }
            };
            progressWindow.Show(this);
            _status.Text = "Download di " + app.Name + " in corso…";
            try
            {
                var progress = new Progress<double>(value => Dispatcher.UIThread.Post(() =>
                {
                    progressBar.Value = value;
                    progressLabel.Text = "Download " + app.Name + " · " + value.ToString("0") + "%";
                    _status.Text = "Download " + app.Name + " · " + value.ToString("0") + "%";
                }));
                var downloaded = await _installer.DownloadAndVerifyAsync(package, progress);
                progressBar.Value = 100;
                progressLabel.Text = "Checksum SHA-256 verificato. Avvio dell'installazione…";
                var record = new DownloadRecord
                {
                    AppId = app.Id, AppName = app.Name, Version = app.Version,
                    FileName = package.FileName, Platform = platform, Status = "Download completato · SHA-256 verificato", UpdatedAt = DateTime.UtcNow
                };
                _state.Downloads.Add(record);
                SaveLocalState();
                _status.Text = "Checksum verificato. Avvio installazione…";
                var result = await _installer.InstallAsync(downloaded, platform);
                record.Status = result;
                record.UpdatedAt = DateTime.UtcNow;
                if (result == "Installazione RPM completata." || result == "Installazione Windows completata.")
                    _state.InstalledVersions[app.Id] = app.Version;
                SaveLocalState();
                _status.Text = "Operazione completata.";
                progressWindow.Close();
                await ShowMessageAsync("Lunar · " + app.Name, result);
                SetPage(_currentPage);
            }
            catch (Exception ex)
            {
                progressWindow.Close();
                _status.Text = "Operazione non completata.";
                await ShowMessageAsync("Errore di download o installazione", ex.Message);
            }
        }
        finally
        {
            _activeInstallations.Remove(app.Id);
        }
    }

    private void ConfigureAutoUpdateTimer()
    {
        _autoUpdateTimer.Stop();
        if (_state.UpdateMode == "auto")
            _autoUpdateTimer.Start();
    }

    private async Task CheckAutomaticUpdatesAsync(bool refreshCatalog)
    {
        if (_automaticUpdateCheckRunning || _catalogLoading || _state.UpdateMode != "auto")
            return;

        _automaticUpdateCheckRunning = true;
        try
        {
            if (refreshCatalog)
                await LoadCatalogAsync(force: true);

            await CheckLunarSelfUpdateAsync(showNotification: true);

            var updates = _catalog
                .Where(app => _state.InstalledVersions.TryGetValue(app.Id, out var installed)
                    && !string.Equals(installed, app.Version, StringComparison.OrdinalIgnoreCase))
                .OrderBy(app => app.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            if (updates.Count == 0)
            {
                _lastNotifiedUpdateSignature = "";
                return;
            }

            var signature = string.Join("|", updates.Select(app => app.Id + ":" + app.Version));
            if (signature == _lastNotifiedUpdateSignature)
                return;

            _lastNotifiedUpdateSignature = signature;
            _status.Text = updates.Count + " aggiornamenti disponibili · installazione sempre previa conferma.";
            await ShowMessageAsync("Aggiornamenti disponibili",
                updates.Count + (updates.Count == 1 ? " aggiornamento è" : " aggiornamenti sono") +
                " disponibili. Apri la sezione Aggiornamenti per controllare i dettagli e scegliere cosa installare. Lunar non installa nulla automaticamente.");
        }
        catch (Exception ex)
        {
            _status.Text = "Controllo aggiornamenti non riuscito: " + ex.Message;
        }
        finally
        {
            _automaticUpdateCheckRunning = false;
        }
    }

    private async Task CheckLunarSelfUpdateAsync(bool showNotification)
    {
        if (_selfUpdateCheckRunning) return;
        _selfUpdateCheckRunning = true;
        try
        {
            var platform = OperatingSystem.IsWindows()
                ? "windows"
                : OperatingSystem.IsLinux() && IsFedoraOrNobara() ? "rpm" : "unsupported";
            _availableLunarUpdate = await _selfUpdater.CheckAsync(platform);
            if (_availableLunarUpdate is null)
            {
                if (!showNotification) _status.Text = "Lunar è aggiornato oppure non esiste un pacchetto per questo sistema.";
                return;
            }

            _status.Text = "È disponibile Lunar " + _availableLunarUpdate.ReleaseTag + ".";
            if (showNotification && _lastNotifiedLunarVersion != _availableLunarUpdate.ReleaseTag)
            {
                _lastNotifiedLunarVersion = _availableLunarUpdate.ReleaseTag;
                await ShowMessageAsync("Aggiornamento di Lunar disponibile",
                    "È disponibile la versione " + _availableLunarUpdate.ReleaseTag +
                    ". Apri Informazioni e scegli Aggiorna Lunar. Il download verrà verificato e l'installazione richiederà conferma.");
            }
        }
        catch (Exception ex)
        {
            _status.Text = "Controllo aggiornamento Lunar non riuscito: " + ex.Message;
        }
        finally
        {
            _selfUpdateCheckRunning = false;
        }
    }

    private async Task InstallLunarUpdateAsync()
    {
        if (_availableLunarUpdate is null)
        {
            await CheckLunarSelfUpdateAsync(showNotification: false);
            if (_availableLunarUpdate is null)
            {
                await ShowMessageAsync("Lunar", "Non è disponibile un aggiornamento compatibile con questo sistema.");
                SetPage("Informazioni");
                return;
            }
        }

        var update = _availableLunarUpdate;
        if (!await ConfirmAsync("Aggiornare Lunar?", "Lunar " + update.ReleaseTag +
            " verrà scaricato dal Worker ufficiale, verificato con SHA-256 e poi avviato tramite il setup o il gestore pacchetti. Lunar si chiuderà per consentire l'aggiornamento."))
            return;

        var progressBar = new ProgressBar { Minimum = 0, Maximum = 100, Value = 0, Height = 14 };
        var progressLabel = Body("Preparazione del download…");
        var progressWindow = new Window
        {
            Title = "Aggiornamento Lunar",
            Width = 430,
            Height = 170,
            MinWidth = 380,
            CanResize = false,
            ShowInTaskbar = false,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Background = Brushes.White,
            Content = new StackPanel
            {
                Margin = new Thickness(22),
                Spacing = 13,
                Children = { Heading("Aggiornamento Lunar", 19), progressLabel, progressBar,
                    Label("Il setup verrà avviato soltanto dopo la verifica SHA-256.", 10, "#687385") }
            }
        };
        progressWindow.Show(this);
        try
        {
            var progress = new Progress<double>(value => Dispatcher.UIThread.Post(() =>
            {
                progressBar.Value = value;
                progressLabel.Text = "Download Lunar · " + value.ToString("0") + "%";
            }));
            var downloaded = await _installer.DownloadAndVerifyAsync(update.Package, progress);
            progressWindow.Close();

            _state.Downloads.Add(new DownloadRecord
            {
                AppId = "lunar",
                AppName = "Lunar",
                Version = update.ReleaseTag,
                FileName = update.Package.FileName,
                Platform = update.Platform,
                Status = "Download completato · SHA-256 verificato",
                UpdatedAt = DateTime.UtcNow
            });
            SaveLocalState();

            using var process = _installer.StartSelfUpdate(downloaded, update.Platform);
            _status.Text = "Setup Lunar avviato. L'applicazione si chiuderà per consentire l'aggiornamento.";
            Close();
        }
        catch (Exception ex)
        {
            progressWindow.Close();
            _status.Text = "Aggiornamento Lunar non completato.";
            await ShowMessageAsync("Errore aggiornamento Lunar", ex.Message);
        }
    }

    private async Task UninstallLunarAsync()
    {
        if (OperatingSystem.IsWindows())
        {
            var uninstallers = FindRegisteredLunarUninstallers();
            if (uninstallers.Count == 0)
            {
                await ShowMessageAsync("Disinstallazione di Lunar", "Non è stata trovata un'installazione di Lunar registrata per questo account Windows. Nessun file verrà eliminato.");
                return;
            }

            var found = string.Join(Environment.NewLine, uninstallers.Select(path => "• " + Path.GetDirectoryName(path)));
            if (!await ConfirmAsync(
                    "Prima conferma",
                    $"Sono state trovate {uninstallers.Count} installazioni registrate di Lunar:{Environment.NewLine}{found}{Environment.NewLine}{Environment.NewLine}Vuoi continuare?"))
                return;

            if (!await ConfirmAsync(
                    "Conferma finale",
                    "Verranno avviati tutti i disinstallatori ufficiali di Lunar trovati in Windows. Saranno rimossi soltanto i file del programma e le relative voci di disinstallazione. Preferiti, cronologia e impostazioni nella cartella utente resteranno intatti. Procedere?"))
                return;

            var started = new List<string>();
            var failures = new List<string>();
            foreach (var uninstaller in uninstallers)
            {
                try
                {
                    var start = new ProcessStartInfo
                    {
                        FileName = uninstaller,
                        WorkingDirectory = Path.GetDirectoryName(uninstaller)!,
                        UseShellExecute = true
                    };
                    start.ArgumentList.Add("/VERYSILENT");
                    start.ArgumentList.Add("/SUPPRESSMSGBOXES");
                    start.ArgumentList.Add("/NORESTART");
                    var process = Process.Start(start);
                    if (process is null) failures.Add(uninstaller);
                    else started.Add(uninstaller);
                }
                catch (Exception ex)
                {
                    failures.Add(Path.GetFileName(uninstaller) + ": " + ex.Message);
                }
            }

            if (started.Count == 0)
            {
                await ShowMessageAsync("Disinstallazione non avviata", "Nessun disinstallatore è stato avviato. Puoi rimuovere Lunar da Impostazioni di Windows.");
                return;
            }

            LunarLog.Write($"Disinstallazione Windows avviata: {started.Count} installazione/i.");
            if (failures.Count > 0)
                LunarLog.Write("Alcuni disinstallatori non sono stati avviati: " + string.Join("; ", failures));
            await ShowMessageAsync(
                "Disinstallazione avviata",
                $"Avviati {started.Count} disinstallatori ufficiali di Lunar. Questa applicazione si chiuderà per consentire la rimozione.");
            Close();
            return;
        }

        if (OperatingSystem.IsLinux())
        {
            var rpm = FindExecutable("rpm");
            var dnf = FindExecutable("dnf");
            var pkexec = FindExecutable("pkexec");
            if (rpm is null || dnf is null || pkexec is null)
            {
                await ShowMessageAsync(
                    "Disinstallazione non disponibile",
                    "Per rimuovere il pacchetto nativo Lunar servono rpm, dnf e pkexec. Puoi comunque rimuovere Lunar dal gestore software della distribuzione.");
                return;
            }

            try
            {
                using var query = Process.Start(new ProcessStartInfo
                {
                    FileName = rpm,
                    ArgumentList = { "-q", "lunar" },
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true
                });
                if (query is null)
                {
                    await ShowMessageAsync("Disinstallazione di Lunar", "Non è stato possibile verificare il pacchetto installato.");
                    return;
                }
                var output = await query.StandardOutput.ReadToEndAsync();
                await query.WaitForExitAsync();
                if (query.ExitCode != 0)
                {
                    await ShowMessageAsync("Disinstallazione di Lunar", "Non risulta installato un pacchetto RPM chiamato lunar. Nessun file verrà eliminato.");
                    return;
                }

                if (!await ConfirmAsync(
                        "Prima conferma",
                        "È installato il pacchetto " + output.Trim() + ". Vuoi avviare la sua rimozione?"))
                    return;

                if (!await ConfirmAsync(
                        "Conferma finale",
                        "Il gestore pacchetti rimuoverà soltanto Lunar. Preferiti, cronologia e impostazioni personali conservati nella cartella utente non verranno cancellati. Procedere?"))
                    return;

                var uninstall = new ProcessStartInfo { FileName = pkexec, UseShellExecute = false };
                uninstall.ArgumentList.Add(dnf);
                uninstall.ArgumentList.Add("remove");
                uninstall.ArgumentList.Add("--assumeyes");
                uninstall.ArgumentList.Add("lunar");
                var process = Process.Start(uninstall);
                if (process is null)
                {
                    await ShowMessageAsync("Disinstallazione non avviata", "Non è stato possibile avviare pkexec.");
                    return;
                }

                LunarLog.Write("Disinstallazione RPM di Lunar avviata tramite pkexec/dnf.");
                await ShowMessageAsync("Disinstallazione avviata", "Il sistema ti chiederà l'autorizzazione amministrativa. Lunar si chiuderà per consentire la rimozione.");
                Close();
            }
            catch (Exception ex)
            {
                LunarLog.Write("Errore durante l'avvio della disinstallazione RPM.", ex);
                await ShowMessageAsync("Errore di disinstallazione", ex.Message);
            }
            return;
        }

        await ShowMessageAsync("Sistema non supportato", "La rimozione guidata è disponibile per Windows e Fedora/Nobara.");
    }

    [SupportedOSPlatform("windows")]
    private static IReadOnlyList<string> FindRegisteredLunarUninstallers()
    {
        const string appKeyName = "{B1A34D19-7A80-4D7B-8B68-5A1D4B89C1F2}_is1";
        const string uninstallPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";
        var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var hives = new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine };
        var views = Environment.Is64BitOperatingSystem
            ? new[] { RegistryView.Registry64, RegistryView.Registry32 }
            : new[] { RegistryView.Registry32 };

        foreach (var hive in hives)
        foreach (var view in views)
        {
            try
            {
                using var root = RegistryKey.OpenBaseKey(hive, view);
                using var uninstall = root.OpenSubKey(uninstallPath, writable: false);
                using var entry = uninstall?.OpenSubKey(appKeyName, writable: false);
                if (entry is null) continue;

                var displayName = entry.GetValue("DisplayName") as string;
                var publisher = entry.GetValue("Publisher") as string;
                if (!string.Equals(displayName, "Lunar", StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(publisher, "Lunar", StringComparison.OrdinalIgnoreCase))
                    continue;

                var uninstaller = ExtractLunarUninstallerPath(entry.GetValue("UninstallString") as string);
                if (uninstaller is not null) found.Add(uninstaller);
            }
            catch (Exception ex)
            {
                LunarLog.Write($"Impossibile leggere una voce di disinstallazione Lunar ({hive}/{view}).", ex);
            }
        }

        return found.OrderBy(path => path, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static string? ExtractLunarUninstallerPath(string? uninstallCommand)
    {
        if (string.IsNullOrWhiteSpace(uninstallCommand)) return null;
        var command = Environment.ExpandEnvironmentVariables(uninstallCommand.Trim());
        string candidate;

        if (command.StartsWith('"'))
        {
            var closingQuote = command.IndexOf('"', 1);
            if (closingQuote <= 1) return null;
            candidate = command[1..closingQuote];
        }
        else
        {
            var exeEnd = command.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            if (exeEnd < 0) return null;
            candidate = command[..(exeEnd + 4)].Trim().Trim('"');
        }

        if (!Path.GetFileName(candidate).StartsWith("unins", StringComparison.OrdinalIgnoreCase)
            || !string.Equals(Path.GetExtension(candidate), ".exe", StringComparison.OrdinalIgnoreCase)
            || !File.Exists(candidate))
            return null;

        return Path.GetFullPath(candidate);
    }

    private static string? FindExecutable(string name)
    {
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (var directory in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            var candidate = Path.Combine(directory, name);
            if (File.Exists(candidate)) return candidate;
        }
        return null;
    }

    private async Task<bool> ConfirmAsync(string title, string message)
    {
        var panel = new StackPanel { Margin = new Thickness(22), Spacing = 14 };
        panel.Children.Add(Heading(title, 20));
        panel.Children.Add(Body(message));
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Spacing = 8 };
        var cancel = new Button { Content = "Annulla" };
        var accept = new Button { Content = "Continua", Background = Brush.Parse(LunarDesignTokens.Success), Foreground = Brushes.White };
        buttons.Children.Add(cancel); buttons.Children.Add(accept); panel.Children.Add(buttons);
        var dialog = new Window { Title = title, Width = 430, Height = 260, MinWidth = 360, WindowStartupLocation = WindowStartupLocation.CenterOwner, Background = Brushes.White, Content = panel };
        cancel.Click += (_, _) => dialog.Close(false);
        accept.Click += (_, _) => dialog.Close(true);
        return await dialog.ShowDialog<bool>(this);
    }

    private async Task ShowMessageAsync(string title, string message)
    {
        var panel = new StackPanel { Margin = new Thickness(22), Spacing = 14 };
        panel.Children.Add(Heading(title, 19));
        panel.Children.Add(Body(message));
        var close = new Button { Content = "Chiudi", HorizontalAlignment = HorizontalAlignment.Right };
        var dialog = new Window { Title = title, Width = 440, Height = 250, MinWidth = 360, WindowStartupLocation = WindowStartupLocation.CenterOwner, Background = Brushes.White, Content = new StackPanel { Children = { panel, close } } };
        close.Click += (_, _) => dialog.Close();
        await dialog.ShowDialog(this);
    }

    private async Task CopyDiagnosticsAsync()
    {
        string diagnostic;
        try
        {
            diagnostic = File.Exists(LunarLog.LogPath)
                ? File.ReadAllText(LunarLog.LogPath)
                : "Lunar non ha ancora creato un log diagnostico.";
            const int maximumCharacters = 100_000;
            if (diagnostic.Length > maximumCharacters)
                diagnostic = diagnostic[^maximumCharacters..];
        }
        catch (Exception ex)
        {
            diagnostic = "Impossibile leggere il log diagnostico: " + ex.Message;
        }

        var clipboard = TopLevel.GetTopLevel(this)?.Clipboard;
        if (clipboard is null)
        {
            await ShowMessageAsync("Diagnostica", "Gli appunti di sistema non sono disponibili. Il log è salvato in:\n" + LunarLog.LogPath);
            return;
        }

        await clipboard.SetTextAsync(diagnostic);
        await ShowMessageAsync("Diagnostica copiata", "Il log diagnostico è stato copiato negli appunti. Controlla il contenuto prima di condividerlo.");
    }

    private async Task LoadCatalogAsync(bool force = false)
    {
        if (_catalogLoading) return;
        _catalogLoading = true;
        var retryRequested = false;
        try
        {
            using var response = await CatalogHttp.GetAsync(CatalogUrl);
            var data = await CatalogParser.ParseResponseAsync(response);
            _catalog.Clear();
            _catalog.AddRange(data.Apps);
            SaveCatalogCache();
            _status.Text = _catalog.Count + " applicazioni nel catalogo · sincronizzato";
        }
        catch (Exception ex)
        {
            LunarLog.Write("Impossibile caricare il catalogo da " + CatalogUrl, ex);
            if (_catalog.Count > 0)
            {
                var cachedAt = _catalogCacheSavedAt?.ToLocalTime().ToString("dd/MM/yyyy HH:mm") ?? "data precedente";
                _status.Text = $"Offline · {_catalog.Count} applicazioni · dati del {cachedAt}";
                retryRequested = false;
            }
            else
            {
                _status.Text = "Impossibile caricare il catalogo · nessuna cache locale disponibile";
                retryRequested = await ShowCatalogErrorAsync();
            }
        }
        finally
        {
            _catalogLoading = false;
            if (_currentPage is "Store" or "Libreria" or "Aggiornamenti")
                SetPage(_currentPage);
        }

        if (retryRequested)
            await LoadCatalogAsync(force: true);
    }

    private async Task<bool> ShowCatalogErrorAsync()
    {
        var message = _catalog.Count > 0
            ? "Impossibile caricare il catalogo. Lunar sta usando la copia locale salvata in precedenza. Puoi riprovare."
            : "Impossibile caricare il catalogo. Controlla la connessione e riprova.";
        var retry = new Button { Content = "Riprova", HorizontalAlignment = HorizontalAlignment.Right };
        var close = new Button { Content = "Chiudi", HorizontalAlignment = HorizontalAlignment.Right };
        var panel = new StackPanel { Margin = new Thickness(22), Spacing = 16 };
        panel.Children.Add(Heading("Impossibile caricare il catalogo", 18));
        panel.Children.Add(Body(message));
        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Spacing = 8 };
        actions.Children.Add(close);
        actions.Children.Add(retry);
        panel.Children.Add(actions);
        var dialog = new Window
        {
            Title = "Lunar · Catalogo",
            Width = 480,
            Height = 230,
            MinWidth = 400,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Background = Brushes.White,
            Content = panel
        };
        retry.Click += (_, _) => dialog.Close(true);
        close.Click += (_, _) => dialog.Close(false);
        return await dialog.ShowDialog<bool>(this);
    }

    private void SaveCatalogCache()
    {
        try
        {
            Directory.CreateDirectory(_configDirectory);
            _catalogCacheSavedAt = DateTimeOffset.UtcNow;
            var snapshot = new CatalogCacheSnapshot
            {
                SavedAt = _catalogCacheSavedAt.Value,
                Apps = _catalog
            };
            File.WriteAllText(
                Path.Combine(_configDirectory, "catalog-cache.json"),
                JsonSerializer.Serialize(snapshot, JsonOptions));
        }
        catch (Exception ex) { LunarLog.Write("Impossibile salvare la cache del catalogo.", ex); }
    }

    private void LoadCatalogCache()
    {
        try
        {
            var path = Path.Combine(_configDirectory, "catalog-cache.json");
            if (!File.Exists(path)) return;

            var contents = File.ReadAllText(path);
            CatalogCacheSnapshot? snapshot = null;
            try { snapshot = JsonSerializer.Deserialize<CatalogCacheSnapshot>(contents, JsonOptions); }
            catch { }

            if (snapshot is not null && snapshot.SavedAt != default && snapshot.Apps is not null)
            {
                _catalog.Clear();
                _catalog.AddRange(snapshot.Apps);
                _catalogCacheSavedAt = snapshot.SavedAt;
                return;
            }

            // Backward compatibility with cache files written by earlier Lunar builds.
            var legacy = CatalogParser.Parse(contents);
            _catalog.Clear();
            _catalog.AddRange(legacy.Apps);
            _catalogCacheSavedAt = File.GetLastWriteTimeUtc(path);
        }
        catch (Exception ex) { LunarLog.Write("Impossibile leggere la cache locale del catalogo.", ex); }
    }

    private sealed class CatalogCacheSnapshot
    {
        public DateTimeOffset SavedAt { get; set; }
        public List<LunarApp> Apps { get; set; } = [];
    }

    private void LoadLocalState()
    {
        try
        {
            var file = Path.Combine(_configDirectory, "settings.json");
            if (File.Exists(file))
            {
                var loaded = JsonSerializer.Deserialize<LocalState>(File.ReadAllText(file), JsonOptions);
                if (loaded is not null)
                {
                    _state.OsPreference = loaded.OsPreference;
                    _state.UpdateMode = loaded.UpdateMode;
                    _state.AppPreferences = new Dictionary<string, string>(loaded.AppPreferences ?? new(), StringComparer.OrdinalIgnoreCase);
                    _state.Favorites = new HashSet<string>(loaded.Favorites ?? new(), StringComparer.OrdinalIgnoreCase);
                    _state.InstalledVersions = new Dictionary<string, string>(loaded.InstalledVersions ?? new(), StringComparer.OrdinalIgnoreCase);
                    _state.Downloads = loaded.Downloads ?? [];
                }
            }
        }
        catch { }
    }

    private void SaveLocalState()
    {
        try
        {
            Directory.CreateDirectory(_configDirectory);
            File.WriteAllText(Path.Combine(_configDirectory, "settings.json"), JsonSerializer.Serialize(_state, JsonOptions));
        }
        catch (Exception ex) { _status.Text = "Non è stato possibile salvare le preferenze: " + ex.Message; }
    }

    private string EffectivePlatform(LunarApp app)
    {
        var preference = GetAppPreference(app);
        if (GetPackage(app, preference) is not null) return preference;
        var fallback = preference == "windows" ? "linux" : "windows";
        return GetPackage(app, fallback) is not null ? fallback : preference;
    }

    private string GetAppPreference(LunarApp app)
    {
        if (_state.AppPreferences.TryGetValue(app.Id, out var appValue) && appValue is "windows" or "linux") return appValue;
        return _state.OsPreference switch { "windows" => "windows", "linux" => "linux", _ => DetectHostPlatform() };
    }

    private static PackageInfo? GetPackage(LunarApp app, string platform)
    {
        if (platform == "windows")
        {
            // Windows EXE packages run natively on Windows or through Wine on Linux.
            if (!OperatingSystem.IsWindows() && !OperatingSystem.IsLinux()) return null;
            var package = app.Packages.Windows;
            return app.Compatibility.Windows.Available
                && PackageInstaller.IsWorkerPackageUrl(package.Url, "windows", package.Sha256)
                && SupportsArchitecture(package, app.Compatibility.Windows.Architectures)
                    ? package : null;
        }

        var compatibleLinux = OperatingSystem.IsLinux()
            && IsFedoraOrNobara()
            && (app.Compatibility.Fedora.Available || app.Compatibility.Nobara.Available);
        var rpm = app.Packages.Rpm;
        var linuxArchitectures = app.Compatibility.Fedora.Architectures
            .Concat(app.Compatibility.Nobara.Architectures);
        return compatibleLinux
            && PackageInstaller.IsWorkerPackageUrl(rpm.Url, "rpm", rpm.Sha256)
            && SupportsArchitecture(rpm, linuxArchitectures)
            ? rpm : null;
    }

    private static bool SupportsArchitecture(PackageInfo package, IEnumerable<string> compatibilityArchitectures) =>
        PlatformCompatibilityRules.SupportsArchitecture(package, compatibilityArchitectures, RuntimeInformation.OSArchitecture);

    private static bool ValidPackage(PackageInfo package, string routePlatform) =>
        PackageInstaller.IsWorkerPackageUrl(package.Url, routePlatform, package.Sha256) &&
        !string.IsNullOrWhiteSpace(package.FileName) &&
        (routePlatform == "windows"
            ? package.FileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
            : package.FileName.EndsWith(".rpm", StringComparison.OrdinalIgnoreCase));

    private static bool IsHttps(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps;

    private string PreferredPlatformName() => GetAppPreference(new LunarApp { Id = "__global__" }) switch
    {
        "windows" => "Windows",
        "linux" => "Fedora / Nobara",
        _ => "Sistema non supportato"
    };
    private static string DetectHostPlatform() => OperatingSystem.IsWindows()
        ? "windows"
        : OperatingSystem.IsLinux() ? "linux" : "unsupported";

    private static bool IsFedoraOrNobara()
    {
        if (!OperatingSystem.IsLinux()) return false;
        try
        {
            var values = File.ReadLines("/etc/os-release")
                .Where(line => line.Contains('='))
                .Select(line => line.Split('=', 2))
                .ToDictionary(parts => parts[0], parts => parts[1].Trim().Trim('"'), StringComparer.OrdinalIgnoreCase);
            var id = values.TryGetValue("ID", out var value) ? value : "";
            var like = values.TryGetValue("ID_LIKE", out var idLike) ? idLike : "";
            return id.Equals("fedora", StringComparison.OrdinalIgnoreCase)
                || id.Equals("nobara", StringComparison.OrdinalIgnoreCase)
                || like.Split(' ', StringSplitOptions.RemoveEmptyEntries).Any(x =>
                    x.Equals("fedora", StringComparison.OrdinalIgnoreCase));
        }
        catch { return false; }
    }
    private static string HostName()
    {
        if (OperatingSystem.IsWindows())
        {
            var version = Environment.OSVersion.Version;
            // Windows 11 uses build 22000 or newer; Windows 10 and 11 share major version 10.
            return version.Build >= 22000 ? "Windows 11" : "Windows 10";
        }
        if (OperatingSystem.IsLinux())
        {
            try
            {
                var line = File.ReadLines("/etc/os-release").FirstOrDefault(x => x.StartsWith("PRETTY_NAME=", StringComparison.Ordinal));
                if (line is not null) return line.Split('=', 2)[1].Trim('"');
            }
            catch { }
            return "Linux";
        }
        return Environment.OSVersion.Platform.ToString();
    }

    private static string GetConfigDirectory()
    {
        if (OperatingSystem.IsWindows())
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Lunar");
        var dataHome = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
        var root = string.IsNullOrWhiteSpace(dataHome)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "share")
            : dataHome;
        return Path.Combine(root, "Lunar");
    }

    private static Border Card() => new()
    {
        Background = Brushes.White,
        BorderBrush = Brush.Parse(LunarDesignTokens.Line),
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(9),
        Padding = new Thickness(20)
    };

    private static Border StatCard(string title, string value)
    {
        var stack = new StackPanel { Spacing = 4 };
        stack.Children.Add(Label(title, 10, "#7A838C"));
        stack.Children.Add(Heading(value, 24));
        return new Border { Background = Brushes.White, BorderBrush = Brush.Parse(LunarDesignTokens.Line), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(17), Child = stack };
    }

    private static Control SettingRow(string title, string value)
    {
        return SettingRow(title, "", Label(value, 11, "#303943"));
    }

    private static Control SettingRow(string title, string description, Control input)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 20, HorizontalAlignment = HorizontalAlignment.Stretch };
        var left = new StackPanel { Spacing = 4, Width = 390 };
        left.Children.Add(Heading(title, 14));
        left.Children.Add(Label(description, 10, "#74808A"));
        row.Children.Add(left); row.Children.Add(input);
        return new Border { Background = Brushes.White, BorderBrush = Brush.Parse(LunarDesignTokens.Line), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(17), Child = row };
    }

    private static string FormatBytes(long bytes)
    {
        if (bytes <= 0) return "dimensione non disponibile";
        string[] units = ["B", "KB", "MB", "GB", "TB"];
        double value = bytes;
        var unit = 0;
        while (value >= 1024 && unit < units.Length - 1)
        {
            value /= 1024;
            unit++;
        }
        return value.ToString("0.#") + " " + units[unit];
    }

    private static TextBlock Heading(string text, double size) => new() { Text = text, FontSize = size, FontWeight = FontWeight.SemiBold, Foreground = Brush.Parse(LunarDesignTokens.Ink), TextWrapping = TextWrapping.Wrap };
    private static TextBlock Body(string text) => new() { Text = text, FontSize = 12, Foreground = Brush.Parse("#626D78"), TextWrapping = TextWrapping.Wrap, LineHeight = 19 };
    private static TextBlock Label(string text, double size, string color) => new() { Text = text, FontSize = size, Foreground = Brush.Parse(color), TextWrapping = TextWrapping.Wrap };
    private static TextBlock Eyebrow(string text) => new() { Text = text, FontSize = 9, FontWeight = FontWeight.Bold, Foreground = Brush.Parse(LunarDesignTokens.Success), LetterSpacing = 1.2 };
    private static Button ActionButton(string text, Action action, string background, bool enabled = true, string foreground = "#FFFFFF")
    {
        var button = new Button
        {
            Content = text,
            Background = Brush.Parse(background),
            Foreground = Brush.Parse(foreground),
            Padding = new Thickness(13, 9),
            FontSize = 11,
            IsEnabled = enabled,
            BorderThickness = new Thickness(0)
        };
        button.Click += (_, _) => action();
        return button;
    }
    private static Button AsyncButton(string text, Func<Task> action, string background, bool enabled = true, string foreground = "#FFFFFF")
    {
        var button = new Button
        {
            Content = text,
            Background = Brush.Parse(background),
            Foreground = Brush.Parse(foreground),
            Padding = new Thickness(13, 9),
            FontSize = 11,
            IsEnabled = enabled,
            BorderThickness = new Thickness(0)
        };
        button.Click += async (_, _) => await action();
        return button;
    }
}

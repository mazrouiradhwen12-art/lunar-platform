using Microsoft.Win32;
using System;
using System.Windows;

namespace Lunar;

public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        LoadDeviceInformation();
    }

    private void LoadDeviceInformation()
    {
        PcNameText.Text = Environment.MachineName;

        string manufacturer = ReadRegistryValue(
            Registry.LocalMachine,
            @"HARDWARE\DESCRIPTION\System\BIOS",
            "SystemManufacturer",
            "");
        string model = ReadRegistryValue(
            Registry.LocalMachine,
            @"HARDWARE\DESCRIPTION\System\BIOS",
            "SystemProductName",
            "");

        if (string.IsNullOrWhiteSpace(model) ||
            model.Contains("To be filled by O.E.M.", StringComparison.OrdinalIgnoreCase))
        {
            PcModelText.Text = "Model unavailable";
        }
        else if (!string.IsNullOrWhiteSpace(manufacturer) &&
                 !manufacturer.Equals("System manufacturer", StringComparison.OrdinalIgnoreCase) &&
                 !model.StartsWith(manufacturer, StringComparison.OrdinalIgnoreCase))
        {
            PcModelText.Text = $"{manufacturer} {model}";
        }
        else
        {
            PcModelText.Text = model;
        }

        string productName = ReadRegistryValue(
            Registry.LocalMachine,
            @"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "ProductName",
            "Windows");
        string displayVersion = ReadRegistryValue(
            Registry.LocalMachine,
            @"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "DisplayVersion",
            "");
        string buildText = ReadRegistryValue(
            Registry.LocalMachine,
            @"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
            "CurrentBuildNumber",
            "0");

        if (productName.StartsWith("Windows 10", StringComparison.OrdinalIgnoreCase) &&
            int.TryParse(buildText, out int build) && build >= 22000)
        {
            productName = productName.Replace("Windows 10", "Windows 11", StringComparison.OrdinalIgnoreCase);
        }

        OsText.Text = string.IsNullOrWhiteSpace(displayVersion)
            ? productName
            : $"{productName} ({displayVersion})";

        ArchitectureText.Text = Environment.Is64BitOperatingSystem ? "64-bit" : "32-bit";
    }

    private static string ReadRegistryValue(
        RegistryKey root,
        string subKey,
        string valueName,
        string fallback)
    {
        try
        {
            using RegistryKey? key = root.OpenSubKey(subKey, writable: false);
            object? value = key?.GetValue(valueName);
            string? result = value?.ToString();
            return string.IsNullOrWhiteSpace(result) ? fallback : result.Trim();
        }
        catch
        {
            return fallback;
        }
    }

    private void ShowView(string view)
    {
        HomeView.Visibility = view == "home" ? Visibility.Visible : Visibility.Collapsed;
        InfoMeView.Visibility = view == "me" ? Visibility.Visible : Visibility.Collapsed;
        InfoYouView.Visibility = view == "you" ? Visibility.Visible : Visibility.Collapsed;

        bool home = view == "home";
        InfoMeButton.Visibility = home ? Visibility.Visible : Visibility.Collapsed;
        InfoYouButton.Visibility = home ? Visibility.Visible : Visibility.Collapsed;
    }

    private void InfoMe_Click(object sender, RoutedEventArgs e) => ShowView("me");
    private void InfoYou_Click(object sender, RoutedEventArgs e) => ShowView("you");
    private void Back_Click(object sender, RoutedEventArgs e) => ShowView("home");
}

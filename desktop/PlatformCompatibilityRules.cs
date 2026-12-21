using System.Runtime.InteropServices;

namespace Lunar.Desktop;

public static class PlatformCompatibilityRules
{
    public static bool SupportsArchitecture(
        PackageInfo package,
        IEnumerable<string> compatibilityArchitectures,
        Architecture hostArchitecture)
    {
        ArgumentNullException.ThrowIfNull(package);
        ArgumentNullException.ThrowIfNull(compatibilityArchitectures);

        var host = Normalize(hostArchitecture.ToString());
        var packageArchitectures = NormalizeSet(package.Architectures);
        var platformArchitectures = NormalizeSet(compatibilityArchitectures);

        // A platform declaration must never override a package that is built
        // for a different CPU architecture. Both declarations are constraints.
        if (packageArchitectures.Count > 0 && !packageArchitectures.Contains(host))
            return false;
        if (platformArchitectures.Count > 0 && !platformArchitectures.Contains(host))
            return false;

        // Older catalog entries may omit both lists. The published packages
        // are x64-only, so only x64 is a safe legacy default.
        return packageArchitectures.Count > 0
            || platformArchitectures.Count > 0
            || host == "x64";
    }

    private static HashSet<string> NormalizeSet(IEnumerable<string> values) =>
        values.Select(Normalize)
            .Where(value => value.Length > 0)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

    private static string Normalize(string value) =>
        value.Trim().ToLowerInvariant() switch
        {
            "x64" or "x86_64" or "amd64" or "x86-64" => "x64",
            "arm64" or "aarch64" => "arm64",
            "x86" or "i386" or "i686" => "x86",
            _ => value.Trim().ToLowerInvariant()
        };
}

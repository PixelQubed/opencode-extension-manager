# Desktop qualification for @pixelqubed/opencode-extension-manager 1.2.0

PixelQubed reviewed and accepted these results on 12 December 2026.

## Test environment

All four packed candidates loaded together in an isolated, signed-out OpenCode Desktop 2.5.1 profile on Windows 11 build 26200 at 125% display scaling. The session used Configurator 1.0.1, Wide Mode 1.1.0, Status Bar 1.1.3 and Extension Manager 1.2.0. No model sessions were created.

Installed listed all four candidates with their stable versions. Discover showed 2,010 plugins and 13 categories. Searching for this package opened the public 1.1.1 detail with MIT licence, maintainer and the OpenDock README through the Licence section. Disabling Status Bar removed its service entry and settings page. Enabling it restored the plugin and its widget.

Fresh installation and upgrade from the previous stable package passed on OpenCode services 2.4.4 and 2.5.1. Native UI checks covered Desktop 2.5.1 only.

## Tested inputs

- Merged source `4f5afa37d233ef771a3f08b8dbe9dee172bd829c`
- Desktop and companion inputs (SHA-256) `87c00235918169ca775703fe9498e6c6b206eddb70c83637dd119091cbe19cb4`
- Local qualification archive (SHA-256) `51890a4f9252c80c2d55152c31e5ff2c41ac8390b2f42bd3901a7464c84dbe99`

The release workflow builds and attests its own archive from the release commit.

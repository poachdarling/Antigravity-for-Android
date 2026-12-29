package com.forgedroid.app.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val ObsidianBg = Color(0xFF090B0E)
val ObsidianSurface = Color(0xFF12161D)
val ObsidianElevated = Color(0xFF171C25)
val ObsidianBorder = Color(0xFF232A36)
val TextPrimary = Color(0xFFF2F4F8)
val TextSecondary = Color(0xFF98A2B3)
val AccentAmber = Color(0xFFF59E0B)
val AccentCyan = Color(0xFF22D3EE)
val StatusOk = Color(0xFF10B981)
val StatusErr = Color(0xFFEF4444)

private val ForgeColorScheme = darkColorScheme(
    primary = AccentAmber,
    onPrimary = Color(0xFF090B0E),
    secondary = AccentCyan,
    onSecondary = Color(0xFF090B0E),
    background = ObsidianBg,
    onBackground = TextPrimary,
    surface = ObsidianSurface,
    onSurface = TextPrimary,
    surfaceVariant = ObsidianElevated,
    onSurfaceVariant = TextSecondary,
    outline = ObsidianBorder,
    error = StatusErr,
)

@Composable
fun ForgeDroidTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = ForgeColorScheme,
        content = content
    )
}

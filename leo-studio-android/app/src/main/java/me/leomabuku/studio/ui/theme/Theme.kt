package me.leomabuku.studio.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val StudioColors = darkColorScheme(
    primary = Color(0xFF7FA97F),
    onPrimary = Color(0xFF101410),
    background = Color(0xFF121412),
    onBackground = Color(0xFFF3EFE7),
    surface = Color(0xFF191C19),
    onSurface = Color(0xFFF3EFE7),
    surfaceVariant = Color(0xFF212521),
    onSurfaceVariant = Color(0xFF9AA29A),
    outline = Color(0xFF2C322C),
    error = Color(0xFFFFB4A8),
)

@Composable
fun LeoStudioTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = StudioColors,
        content = content
    )
}

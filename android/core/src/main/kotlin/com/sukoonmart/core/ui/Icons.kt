package com.sukoonmart.core.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** Icons that Material's small set does not have, drawn as lines so that they match its outlined ones. Each is made when it is first used. */
object AppIcons {
    val Grid by icon("M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z M15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z M5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z M15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z")
    val Receipt by icon("M5 3l2 1.5l2 -1.5l3 1.5l3 -1.5l2 1.5l2 -1.5v18l-2 -1.5l-2 1.5l-3 -1.5l-3 1.5l-2 -1.5l-2 1.5z M9 9h6 M9 13h6")
    val Bag by icon("M6 8h12l1 12h-14z M9 10.5v-4a3 3 0 0 1 6 0v4")
    val Wallet by icon("M18 7v-2a1 1 0 0 0 -1 -1h-11a2 2 0 0 0 0 4h13a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-13a2 2 0 0 1 -2 -2v-12 M16 14h0.01")
    val Shop by icon("M5 11v9h14v-9 M4 4h16l1 5a3 3 0 0 1 -6 0a3 3 0 0 1 -6 0a3 3 0 0 1 -6 0z M10 20v-5h4v5")
    val Box by icon("M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9z M12 12l8 -4.5 M12 12v9 M12 12l-8 -4.5 M16 5.25l-8 4.5")
    val Scooter by icon("M6 17m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0 M18 17m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0 M8.5 17h5a5 5 0 0 1 3.5 -5l-2 -7h-2.5 M3.5 13.5a4 4 0 0 1 2.5 -1.5h5 M4 9h6v3h-6z")
    val Tag by icon("M4 5v6l9 9l7 -7l-9 -9h-6a1 1 0 0 0 -1 1z M8 8h0.01")
    val Clock by icon("M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0 M12 7v5l3 2")
    val Alert by icon("M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0 M12 7.5v5 M12 16h0.01")
    val Chat by icon("M4 20l1.3 -3.9a8.5 8.5 0 1 1 3.2 2.9z M8.5 11.5h0.01 M12 11.5h0.01 M15.5 11.5h0.01")
    val Language by icon("M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0 M3.6 9h16.8 M3.6 15h16.8 M12 3a15 15 0 0 0 0 18 M12 3a15 15 0 0 1 0 18")
    val Filter by icon("M4 7h9 M17 7h3 M15 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0 M4 17h3 M11 17h9 M9 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0")
    val Sort by icon("M7 5v14 M4 16l3 3l3 -3 M17 19v-14 M14 8l3 -3l3 3")
    val Bank by icon("M3 10l9 -6l9 6z M5 10v8 M10 10v8 M14 10v8 M19 10v8 M3 20.5h18")
    val Return by icon("M9 14l-5 -5l5 -5 M4 9h10a5.5 5.5 0 0 1 0 11h-3")
    val Camera by icon("M5 7h2l2 -3h6l2 3h2a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2z M12 13m-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0")
    val Document by icon("M14 3v5h5 M6 3h8l5 5v12a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z M9 13h6 M9 17h6")
    val Minus by icon("M5 12h14")
    val Target by icon("M12 12m-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0 M12 12h0.01 M12 3v3 M12 18v3 M3 12h3 M18 12h3")
    val Way by icon("M20 4l-6.5 16l-3 -6.5l-6.5 -3z")
    val Logout by icon("M14 8v-3a1 1 0 0 0 -1 -1h-7a1 1 0 0 0 -1 1v14a1 1 0 0 0 1 1h7a1 1 0 0 0 1 -1v-3 M10 12h11 M18 9l3 3l-3 3")

    private fun icon(path: String) = lazy(LazyThreadSafetyMode.NONE) {
        ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
            .addPath(addPathNodes(path), stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()
    }
}

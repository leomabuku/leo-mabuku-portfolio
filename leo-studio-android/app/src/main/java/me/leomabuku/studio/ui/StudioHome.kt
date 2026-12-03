package me.leomabuku.studio.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import me.leomabuku.studio.data.MediaItem
import me.leomabuku.studio.data.Overview
import me.leomabuku.studio.data.Release
import me.leomabuku.studio.data.StudioApiClient
import me.leomabuku.studio.data.StudioMessage
import me.leomabuku.studio.data.Section

private enum class Tab(val label: String) {
    Overview("Overview"),
    Messages("Messages"),
    Content("Content"),
    Media("Media"),
    History("History"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StudioHome(api: StudioApiClient, onSignedOut: () -> Unit) {
    var tab by remember { mutableIntStateOf(0) }
    var signedOutBecauseExpired by remember { mutableStateOf(false) }
    // A revoked or expired token means the sign-in screen, not a dead end.
    fun handle(failure: StudioApiClient.Failure) {
        if (failure.signedOut) {
            signedOutBecauseExpired = true
            onSignedOut()
        }
    }

    Scaffold(
        topBar = { TopAppBar(title = { Text("Leo Studio") }) },
        bottomBar = {
            NavigationBar {
                Tab.entries.forEachIndexed { index, item ->
                    NavigationBarItem(
                        selected = tab == index,
                        onClick = { tab = index },
                        icon = {
                            Icon(
                                when (item) {
                                    Tab.Overview -> Icons.Default.Dashboard
                                    Tab.Messages -> Icons.Default.Email
                                    Tab.Content -> Icons.Default.Settings
                                    Tab.Media -> Icons.Default.Image
                                    Tab.History -> Icons.Default.History
                                },
                                contentDescription = item.label,
                            )
                        },
                        label = { Text(item.label) },
                    )
                }
            }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (signedOutBecauseExpired) {
                Text(
                    "Your sign-in expired. Please sign in again.",
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(16.dp),
                )
            }
            when (Tab.entries[tab]) {
                Tab.Overview -> OverviewTab(api, ::handle)
                Tab.Messages -> MessagesTab(api, ::handle)
                Tab.Content -> ContentTab(api, ::handle)
                Tab.Media -> MediaTab(api, ::handle)
                Tab.History -> HistoryTab(api, ::handle)
            }
        }
    }

    // Signing out is deliberate and local; the web Studio's Settings covers a
    // device that was lost, which is the case that actually matters.
}

@Composable
private fun Loading() = Row(
    modifier = Modifier.fillMaxWidth().padding(32.dp),
    horizontalArrangement = Arrangement.Center,
) { CircularProgressIndicator() }

@Composable
private fun FailureText(message: String, onRetry: () -> Unit) = Column(Modifier.padding(20.dp)) {
    Text(message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    TextButton(onClick = onRetry) { Text("Try again") }
}

@Composable
private fun OverviewTab(api: StudioApiClient, onFailure: (StudioApiClient.Failure) -> Unit) {
    var data by remember { mutableStateOf<Overview?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        error = null
        when (val result = api.overview()) {
            is StudioApiClient.Result.Ok -> data = result.value
            is StudioApiClient.Result.Error -> {
                onFailure(result.failure)
                error = result.failure.message
            }
        }
    }

    when {
        error != null -> FailureText(error!!) { reload++ }
        data == null -> Loading()
        else -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            StatCard("Unread messages", data!!.unreadMessages.toString())
            StatCard("Total messages", data!!.totalMessages.toString())
            StatCard(
                "Publishing",
                if (data!!.publishing?.canPublish == true) "Ready" else "Not working",
                detail = data!!.publishing?.message,
            )
            StatCard("Database", if (data!!.databaseConnected) "Connected" else "Not connected")
        }
    }
}

@Composable
private fun StatCard(label: String, value: String, detail: String? = null) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium)
            Text(value, style = MaterialTheme.typography.headlineSmall)
            if (!detail.isNullOrBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun MessagesTab(api: StudioApiClient, onFailure: (StudioApiClient.Failure) -> Unit) {
    var messages by remember { mutableStateOf<List<StudioMessage>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(reload) {
        when (val result = api.messages()) {
            is StudioApiClient.Result.Ok -> messages = result.value
            is StudioApiClient.Result.Error -> {
                onFailure(result.failure)
                error = result.failure.message
            }
        }
    }

    when {
        error != null -> FailureText(error!!) { reload++ }
        messages == null -> Loading()
        messages!!.isEmpty() -> Text("No messages yet.", Modifier.padding(20.dp))
        else -> LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(messages!!) { message ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp)) {
                        Text(message.subject, style = MaterialTheme.typography.titleMedium)
                        Text(
                            "${message.name} · ${message.email}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(message.message, style = MaterialTheme.typography.bodyMedium)
                        if (message.status == "unread") {
                            TextButton(onClick = {
                                scope.launch {
                                    if (api.setMessageStatus(message.id, "read") is StudioApiClient.Result.Ok) reload++
                                }
                            }) { Text("Mark as read") }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ContentTab(api: StudioApiClient, onFailure: (StudioApiClient.Failure) -> Unit) {
    var sections by remember { mutableStateOf<List<Section>?>(null) }
    var editing by remember { mutableStateOf<Section?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        when (val result = api.manifest()) {
            is StudioApiClient.Result.Ok -> sections = result.value
            is StudioApiClient.Result.Error -> {
                onFailure(result.failure)
                error = result.failure.message
            }
        }
    }

    val open = editing
    if (open != null) {
        SectionEditor(
            api = api,
            section = open,
            onDone = { editing = null; reload++ },
            onExpired = { onFailure(StudioApiClient.Failure(it, 401, signedOut = true)) },
        )
        return
    }

    when {
        error != null -> FailureText(error!!) { reload++ }
        sections == null -> Loading()
        else -> LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            item {
                Text(
                    "Tap a section to edit it. Changes are published only when you press Publish.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            items(sections!!) { section ->
                Card(
                    Modifier.fillMaxWidth(),
                    onClick = { editing = section },
                ) {
                    Column(Modifier.padding(14.dp)) {
                        Text(section.label, style = MaterialTheme.typography.titleMedium)
                        Text(
                            section.pages.joinToString(", ").ifBlank { "—" },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            "${section.records.size} record${if (section.records.size == 1) "" else "s"}",
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MediaTab(api: StudioApiClient, onFailure: (StudioApiClient.Failure) -> Unit) {
    var files by remember { mutableStateOf<List<MediaItem>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        when (val result = api.media()) {
            is StudioApiClient.Result.Ok -> files = result.value
            is StudioApiClient.Result.Error -> {
                onFailure(result.failure)
                error = result.failure.message
            }
        }
    }

    when {
        error != null -> FailureText(error!!) { reload++ }
        files == null -> Loading()
        else -> LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(files!!) { file ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp)) {
                        Text(
                            file.url.substringAfterLast('/'),
                            style = MaterialTheme.typography.titleSmall,
                        )
                        Text(
                            if (file.unused) "Not used anywhere" else "Used in ${file.usedIn.size} place(s)",
                            style = MaterialTheme.typography.bodySmall,
                            color = if (file.unused) MaterialTheme.colorScheme.tertiary
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryTab(api: StudioApiClient, onFailure: (StudioApiClient.Failure) -> Unit) {
    var releases by remember { mutableStateOf<List<Release>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        when (val result = api.releases()) {
            is StudioApiClient.Result.Ok -> releases = result.value
            is StudioApiClient.Result.Error -> {
                onFailure(result.failure)
                error = result.failure.message
            }
        }
    }

    when {
        error != null -> FailureText(error!!) { reload++ }
        releases == null -> Loading()
        releases!!.isEmpty() -> Text("No publishes recorded yet.", Modifier.padding(20.dp))
        else -> LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(releases!!) { release ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp)) {
                        Text(release.title.ifBlank { "Publish" }, style = MaterialTheme.typography.titleSmall)
                        Text(
                            "${release.status} · ${release.createdAt}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        release.commitSha?.let {
                            Text(it.take(7), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
        }
    }
}

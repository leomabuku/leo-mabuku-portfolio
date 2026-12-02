package me.leomabuku.studio

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.History
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import me.leomabuku.studio.data.*
import me.leomabuku.studio.ui.theme.LeoStudioTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            LeoStudioTheme {
                LeoStudioApp()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LeoStudioApp() {
    val client = remember { StudioApiClient() }
    val scope = rememberCoroutineScope()
    var selectedTab by remember { mutableIntStateOf(0) }
    var overview by remember { mutableStateOf<OverviewData?>(null) }
    var messages by remember { mutableStateOf<List<StudioMessage>>(emptyList()) }
    var projects by remember { mutableStateOf<List<StudioProject>>(emptyList()) }
    var auditLogs by remember { mutableStateOf<List<AuditLogItem>>(emptyList()) }
    var errorText by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(selectedTab) {
        scope.launch {
            errorText = null
            when (selectedTab) {
                0 -> client.fetchOverview().onSuccess { overview = it }.onFailure { errorText = it.message }
                1 -> client.fetchMessages().onSuccess { messages = it }.onFailure { errorText = it.message }
                2 -> client.fetchProjects().onSuccess { projects = it }.onFailure { errorText = it.message }
                3 -> client.fetchAuditLogs().onSuccess { auditLogs = it }.onFailure { errorText = it.message }
            }
        }
    }

    Scaffold(
        topBar = { TopAppBar(title = { Text("Leo Studio") }) },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(selected = selectedTab == 0, onClick = { selectedTab = 0 }, icon = { Icon(Icons.Default.Dashboard, "Overview") }, label = { Text("Overview") })
                NavigationBarItem(selected = selectedTab == 1, onClick = { selectedTab = 1 }, icon = { Icon(Icons.Default.Email, "Messages") }, label = { Text("Messages") })
                NavigationBarItem(selected = selectedTab == 2, onClick = { selectedTab = 2 }, icon = { Icon(Icons.Default.Folder, "Projects") }, label = { Text("Projects") })
                NavigationBarItem(selected = selectedTab == 3, onClick = { selectedTab = 3 }, icon = { Icon(Icons.Default.History, "Audit") }, label = { Text("Audit") })
            }
        }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp)) {
            if (errorText != null) {
                Text("Sign in required (API returned: $errorText)", color = MaterialTheme.colorScheme.error)
                return@Column
            }
            when (selectedTab) {
                0 -> overview?.let { data ->
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("Unread Messages", style = MaterialTheme.typography.labelMedium)
                                Text("${data.unreadMessages}", style = MaterialTheme.typography.headlineMedium)
                            }
                        }
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("Total Messages", style = MaterialTheme.typography.labelMedium)
                                Text("${data.totalMessages}", style = MaterialTheme.typography.headlineMedium)
                            }
                        }
                    }
                } ?: Text("Loading overview…")
                1 -> LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(messages) { msg ->
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text(msg.subject, style = MaterialTheme.typography.titleMedium)
                                Text("${msg.name} · ${msg.status}", style = MaterialTheme.typography.bodySmall)
                                Spacer(Modifier.height(4.dp))
                                Text(msg.message, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
                2 -> LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(projects) { p ->
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text(p.name, style = MaterialTheme.typography.titleMedium)
                                Text("${p.year} · ${p.status}", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
                3 -> LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(auditLogs) { log ->
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(12.dp)) {
                                Text("${log.action} · ${log.target}", style = MaterialTheme.typography.titleSmall)
                                Text(log.createdAt, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
}

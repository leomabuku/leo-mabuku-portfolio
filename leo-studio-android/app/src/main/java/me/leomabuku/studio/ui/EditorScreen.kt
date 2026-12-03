package me.leomabuku.studio.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import me.leomabuku.studio.data.PublishResult
import me.leomabuku.studio.data.Record
import me.leomabuku.studio.data.Section
import me.leomabuku.studio.data.StudioApiClient
import org.json.JSONArray
import org.json.JSONObject

/**
 * Editing one section on a phone.
 *
 * Design decisions worth stating:
 *
 * - **Every field is a multi-line box.** The web editor learned this the hard way:
 *   a single-line field silently drops a newline, and the hero headline is two
 *   lines. A phone keyboard makes that failure even easier to hit.
 * - **The raw value is edited as text, not parsed into a form.** The manifest's
 *   records carry JSON that varies per section; a generic form would guess wrong
 *   and lose fields. Text preserves whatever is there, and the server validates.
 * - **Publish is the only commit.** Nothing is sent until Publish is pressed, and
 *   the response carries the undo handle, so a mistake is one tap from reversed.
 */
@Composable
fun SectionEditor(
    api: StudioApiClient,
    section: Section,
    onDone: () -> Unit,
    onExpired: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val drafts = remember(section.id) {
        mutableStateListOf<String>().also { list ->
            section.records.forEach { list.add(pretty(it)) }
        }
    }
    var publishing by remember { mutableStateOf(false) }
    var banner by remember { mutableStateOf<String?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var published by remember { mutableStateOf<PublishResult?>(null) }
    var showUndo by remember { mutableStateOf(false) }

    fun publish() {
        publishing = true
        failure = null
        banner = null
        scope.launch {
            val parsed = mutableListOf<JSONObject>()
            for ((index, text) in drafts.withIndex()) {
                try {
                    parsed.add(JSONObject(text))
                } catch (_: Exception) {
                    publishing = false
                    failure = "Record ${index + 1} is not valid JSON. Nothing was published."
                    return@launch
                }
            }
            val content: Any = if (section.records.size == 1) parsed.first() else JSONArray(parsed)

            when (val result = api.save(section.file, content)) {
                is StudioApiClient.Result.Ok -> {
                    published = result.value
                    banner = result.value.message
                    publishing = false
                }
                is StudioApiClient.Result.Error -> {
                    publishing = false
                    if (result.failure.signedOut) onExpired(result.failure.message)
                    else failure = result.failure.message
                }
            }
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text(section.label, style = MaterialTheme.typography.headlineSmall)
        Text(
            section.pages.joinToString(", ").ifBlank { "—" },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(16.dp))

        section.records.forEachIndexed { index, record ->
            Card(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                Column(Modifier.padding(14.dp)) {
                    Text(
                        record.title.ifBlank { "Record ${index + 1}" },
                        style = MaterialTheme.typography.titleSmall,
                    )
                    if (record.subtitle.isNotBlank()) {
                        Text(
                            record.subtitle,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = drafts[index],
                        onValueChange = { drafts[index] = it },
                        modifier = Modifier.fillMaxWidth(),
                        textStyle = MaterialTheme.typography.bodySmall,
                        minLines = 6,
                        maxLines = 20,
                    )
                }
            }
        }

        if (failure != null) {
            Text(failure!!, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            Spacer(Modifier.height(8.dp))
        }
        if (banner != null) {
            Text(banner!!, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall)
            Spacer(Modifier.height(8.dp))
        }

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(onClick = { publish() }, enabled = !publishing) {
                if (publishing) CircularProgressIndicator(Modifier.height(16.dp), strokeWidth = 2.dp)
                else Text("Publish")
            }
            if (published?.undoAvailable == true) {
                TextButton(onClick = { showUndo = true }) { Text("Undo this publish") }
            }
            TextButton(onClick = onDone) { Text("Close") }
        }
    }

    if (showUndo && published?.revisionId != null) {
        AlertDialog(
            onDismissRequest = { showUndo = false },
            title = { Text("Undo this publish?") },
            text = {
                Text(
                    "The values from before this publish will be put back, and the undo itself " +
                        "is recorded so it can be reversed too."
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    showUndo = false
                    scope.launch {
                        when (val result = api.restore(published!!.revisionId!!)) {
                            is StudioApiClient.Result.Ok -> banner = result.value
                            is StudioApiClient.Result.Error -> {
                                if (result.failure.signedOut) onExpired(result.failure.message)
                                else failure = result.failure.message
                            }
                        }
                    }
                }) { Text("Undo") }
            },
            dismissButton = { TextButton(onClick = { showUndo = false }) { Text("Keep it") } },
        )
    }
}

/** JSON as readable text. Two-space indent is easier to scan on a phone than one. */
private fun pretty(record: Record): String = record.fields.toString(2)

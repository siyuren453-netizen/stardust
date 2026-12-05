package expo.modules.t3agentnotifications

import android.content.Context
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

internal data class ActivityRow(val status: String, val title: String, val project: String)

internal enum class ActivityPhase(
  val status: String,
  val statusRes: Int,
  val chip: Int,
  val action: Int,
  val color: Int
) {
  STARTING("Connecting", R.string.agent_notification_connecting, R.string.agent_notification_working, R.string.agent_notification_open, R.color.agent_activity_working),
  RUNNING("Working", R.string.agent_notification_working, R.string.agent_notification_working, R.string.agent_notification_open, R.color.agent_activity_working),
  APPROVAL(
    "Approval",
    R.string.agent_notification_approval,
    R.string.agent_notification_approve,
    R.string.agent_notification_approve,
    R.color.agent_activity_attention
  ),
  INPUT(
    "Input",
    R.string.agent_notification_input,
    R.string.agent_notification_answer,
    R.string.agent_notification_answer,
    R.color.agent_activity_input
  ),
  STALE(
    "Waiting",
    R.string.agent_notification_waiting,
    R.string.agent_notification_waiting,
    R.string.agent_notification_open,
    R.color.agent_activity_waiting
  ),
  COMPLETED(
    "Done",
    R.string.agent_notification_done,
    R.string.agent_notification_done,
    R.string.agent_notification_open,
    R.color.agent_activity_done
  ),
  FAILED(
    "Failed",
    R.string.agent_notification_failed,
    R.string.agent_notification_failed,
    R.string.agent_notification_open,
    R.color.agent_activity_failed
  );

  val needsUser get() = this == APPROVAL || this == INPUT
  val finished get() = this == COMPLETED || this == FAILED

  companion object {
    fun forStatus(status: String) = entries.firstOrNull { it.status == status }
  }
}

/** The relay orders rows and their deep link together; never reorder them in the client. */
internal fun activityRows(data: Map<String, String>) = (0..4).mapNotNull {
  val parts = data["activity_line_$it"]?.split('\t', limit = 3) ?: return@mapNotNull null
  if (parts.size != 3 || parts[1].isBlank()) {
    null
  } else {
    ActivityRow(parts[0].take(40), parts[1].take(120), parts[2].take(120))
  }
}

internal fun activityPhase(data: Map<String, String>, rows: List<ActivityRow>): ActivityPhase? =
  when (data["activity_phase"]?.takeIf { it.isNotBlank() }) {
    "starting" -> ActivityPhase.STARTING
    "running" -> ActivityPhase.RUNNING
    "waiting_for_approval" -> ActivityPhase.APPROVAL
    "waiting_for_input" -> ActivityPhase.INPUT
    "stale" -> ActivityPhase.STALE
    "completed" -> ActivityPhase.COMPLETED
    "failed" -> ActivityPhase.FAILED
    else -> rows.firstOrNull()?.let { ActivityPhase.forStatus(it.status) }
  }

internal class ActivityPresentation(
  data: Map<String, String>,
  private val active: Boolean,
  private val copy: Context
) {
  private val rows = activityRows(data)
  private val hero = rows.firstOrNull()
  val phase = activityPhase(data, rows)
  private val activeCount = data["activity_active_count"]?.toIntOrNull()?.coerceAtLeast(0)
    ?: rows.count { ActivityPhase.forStatus(it.status)?.finished != true }
  private val attentionCount = data["activity_attention_count"]?.toIntOrNull()?.coerceAtLeast(0)
    ?: rows.count { ActivityPhase.forStatus(it.status)?.needsUser == true }
  private val failedCount = rows.count { it.status == ActivityPhase.FAILED.status }
  val threadCount =
    activeCount + rows.count { ActivityPhase.forStatus(it.status)?.finished == true }
  private val singleProject = rows.map { it.project }.distinct().size == 1
  private val legacyBody = (0..4).mapNotNull { data["activity_line_$it"]?.take(300) }
    .takeIf { it.isNotEmpty() }?.joinToString("\n")
    ?: data["activity_body"].orEmpty().take(240)

  val summary = when {
    hero == null -> data["activity_title"]?.takeIf { it.isNotBlank() }?.take(120)
      ?: copy.getString(R.string.agent_notification_activity)
    rows.size == 1 -> hero.title
    attentionCount > 0 -> copy.resources.getQuantityString(
      R.plurals.agent_notification_needs_you, attentionCount, attentionCount
    )
    activeCount > 0 && failedCount > 0 -> copy.getString(R.string.agent_notification_failed_count, failedCount)
    activeCount > 0 -> copy.getString(R.string.agent_notification_working_count, activeCount)
    failedCount > 0 -> copy.getString(R.string.agent_notification_finished_failed_count, failedCount)
    else -> copy.getString(R.string.agent_notification_all_finished)
  }

  val chip = when {
    !active -> copy.getString(
      if (phase == ActivityPhase.FAILED) R.string.agent_notification_failed else R.string.agent_notification_done
    )
    phase == null -> data["activity_chip"]?.takeIf { it.isNotBlank() }?.take(7)
      ?: copy.getString(R.string.agent_notification_active)
    phase == ActivityPhase.RUNNING && activeCount > 1 ->
      copy.getString(R.string.agent_notification_live_count, if (activeCount > 9) "9+" else activeCount.toString())
    else -> copy.getString(phase.chip)
  }

  val action = if (active) copy.getString(phase?.action ?: R.string.agent_notification_open) else null

  fun applyTo(builder: NotificationCompat.Builder, context: Context) {
    val tint = phase?.let { ContextCompat.getColor(context, it.color) }
    if (tint != null) builder.setColor(tint)
    // Tint the summary only when it names an outcome or a request; a plain
    // "3 working" stays neutral so the accent keeps meaning something.
    val tintedSummary = tint != null && rows.size > 1 && phase != ActivityPhase.RUNNING &&
      phase != ActivityPhase.STARTING
    builder.setContentTitle(if (tintedSummary) tinted(summary, tint!!) else summary)
    if (rows.size > 1) {
      builder.setSubText(
        listOfNotNull(
          hero!!.project.takeIf { singleProject && it.isNotBlank() },
          if (activeCount > 0) copy.getString(R.string.agent_notification_active_count, activeCount)
          else copy.getString(R.string.agent_notification_thread_count, threadCount)
        ).joinToString(" · ")
      )
    }
    val body = body(context)
    val lineBreak = body.indexOf('\n')
    val firstLine = if (lineBreak >= 0) body.subSequence(0, lineBreak) else body
    builder.setContentText(firstLine).setStyle(NotificationCompat.BigTextStyle().bigText(body))
    // Thread update timestamps can change while an approval remains pending.
    // Leave the timer hidden until the payload has a stable phase-entry timestamp.
    builder.setShowWhen(false).setUsesChronometer(false)
  }

  private fun body(context: Context): CharSequence = when {
    hero == null -> legacyBody
    rows.size == 1 -> statusLine(context, hero.copy(title = hero.project), "")
    else -> SpannableStringBuilder().apply {
      rows.forEachIndexed { index, row ->
        if (index > 0) append("\n")
        append(statusLine(context, row, row.project.takeUnless { singleProject }.orEmpty()))
      }
    }
  }

  private fun statusLine(context: Context, row: ActivityRow, trailing: String): CharSequence =
    SpannableStringBuilder().apply {
      val status = ActivityPhase.forStatus(row.status)
      val color = ContextCompat.getColor(context, status?.color ?: R.color.agent_activity_waiting)
      append(tinted(status?.let { copy.getString(it.statusRes) } ?: row.status, color, bold = true))
      append(" ").append(row.title)
      // Promoted cards drop text color, so the separator has to do the work of the dimming.
      if (trailing.isNotBlank()) {
        val start = length
        append(" · ").append(trailing)
        setSpan(
          ForegroundColorSpan(ContextCompat.getColor(context, R.color.agent_activity_waiting)),
          start,
          length,
          Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
      }
    }

  private fun tinted(text: String, color: Int, bold: Boolean = false) =
    SpannableStringBuilder(text).apply {
      setSpan(ForegroundColorSpan(color), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      if (bold) setSpan(StyleSpan(Typeface.BOLD), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
}

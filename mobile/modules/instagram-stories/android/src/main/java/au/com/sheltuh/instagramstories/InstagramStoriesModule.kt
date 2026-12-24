package au.com.sheltuh.instagramstories

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val INSTAGRAM = "com.instagram.android"
private const val ADD_TO_STORY = "com.instagram.share.ADD_TO_STORY"

/** Meta's "Sharing to Stories" on Android: an intent to Instagram's story composer, with the image as its background. */
class InstagramStoriesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("InstagramStories")

    // `image` is a content:// address (expo-file-system's own provider). Answers false when Instagram isn't installed.
    AsyncFunction("shareBackgroundImage") { image: Uri, appId: String ->
      val activity = appContext.currentActivity
      val intent = Intent(ADD_TO_STORY).apply {
        setPackage(INSTAGRAM)
        setDataAndType(image, "image/jpeg")
        putExtra("source_application", appId)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      if (activity == null || intent.resolveActivity(activity.packageManager) == null) {
        false
      } else {
        try {
          // For a result, as Meta's sample does: Instagram then knows which app it came from.
          activity.startActivityForResult(intent, 0)
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }.runOnQueue(Queues.MAIN)
  }
}

package expo.modules.t3nativecontrols

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.text.format.DateFormat
import android.webkit.MimeTypeMap
import androidx.annotation.RequiresApi
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileNotFoundException
import java.net.URI
import java.util.Locale

class GlimmerDownloadsFileProvider : FileProvider()

class T3NativeControlsModule : Module() {
  private var filePreviewPromise: Promise? = null

  @Suppress("TooGenericExceptionCaught") // Clear the pending promise before rethrowing.
  override fun definition() = ModuleDefinition {
    Name("T3NativeControls")

    // React Native sets this once, at launch, from the system theme rather than the app's.
    AsyncFunction("setNavigationBarStyle") { light: Boolean ->
      // Below Android 10, React Native paints the navigation bar color itself.
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction
      val window = appContext.currentActivity?.window ?: return@AsyncFunction
      val controller = WindowCompat.getInsetsController(window, window.decorView)
      controller.isAppearanceLightNavigationBars = light
    }.runOnQueue(Queues.MAIN)

    Function("is24HourFormat") {
      val context = appContext.reactContext ?: error("The app is not active.")
      DateFormat.is24HourFormat(context)
    }

    AsyncFunction("generateDpopKey") { T3DpopKeys.generate() }

    AsyncFunction("dpopKeyMatches") { privateKey: ByteArray, publicKey: ByteArray ->
      T3DpopKeys.matches(privateKey, publicKey)
    }

    AsyncFunction("signDpop") { key: ByteArray, input: ByteArray -> T3DpopKeys.sign(key, input) }

    AsyncFunction("openFile") { uri: String, mimeType: String, promise: Promise ->
      check(filePreviewPromise == null) { "A document viewer is already open." }
      val activity = appContext.currentActivity ?: error("The app is not active.")
      val file = File(URI(uri)).canonicalFile
      require(file.isFile) { "The file is no longer available." }
      val contentUri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.FileSystemFileProvider",
        file
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, mimeType)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      filePreviewPromise = promise
      try {
        activity.startActivityForResult(intent, 7343)
      } catch (error: Exception) {
        filePreviewPromise = null
        throw error
      }
    }

    AsyncFunction("saveImageToLibrary") { uri: String, mimeType: String, name: String ->
      val context = appContext.reactContext ?: error("The app is not active.")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        saveImageToPictures(context, Uri.parse(uri), mimeType, name)
      } else {
        error("Saving images needs Android 10 or later.")
      }
    }

    AsyncFunction("saveFileToPublicDownloads") { sourceUri: String, fileName: String, mimeType: String? ->
      val context = appContext.reactContext ?: error("The app is not active.")
      val name = fileName.trim()
      require(name.isNotEmpty() && name != "." && name != ".." && name.none { it in "/\\\u0000" }) {
        "Invalid download file name."
      }
      val source = Uri.parse(sourceUri)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        saveMediaStoreDownload(context, source, name, downloadMimeType(name, mimeType))
      } else {
        saveLegacyPublicDownload(context, source, name)
      }
    }

    AsyncFunction("getPublicDownloadInfo") { uriOrPath: String ->
      val context = appContext.reactContext ?: error("The app is not active.")
      val uri = Uri.parse(uriOrPath)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && uri.scheme == "content") {
        readMediaStoreDownload(context, uri)
      } else {
        legacyPublicDownload(uri)?.takeIf(File::isFile)?.let(::publicFileInfo)
      }
    }

    AsyncFunction("deletePublicDownload") { uriOrPath: String ->
      val context = appContext.reactContext ?: error("The app is not active.")
      val uri = Uri.parse(uriOrPath)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && uri.scheme == "content") {
        if (readMediaStoreDownload(context, uri) == null) return@AsyncFunction false
        if (context.contentResolver.delete(uri, null, null) > 0) return@AsyncFunction true
        check(readMediaStoreDownload(context, uri) == null) { "Could not delete the download." }
        return@AsyncFunction false
      }
      val file = legacyPublicDownload(uri) ?: localDownload(context, uri)
        ?: error("The file is outside the download directories.")
      if (!file.isFile) return@AsyncFunction false
      check(file.delete() || !file.exists()) { "Could not delete the download." }
      true
    }

    AsyncFunction("openDownloadedFile") { uriOrPath: String, mimeType: String? ->
      val context = appContext.reactContext ?: error("The app is not active.")
      val file = resolveDownloadForIntent(context, uriOrPath, mimeType)
        ?: return@AsyncFunction downloadStatus("missing")
      if (file.mimeType == APK_MIME_TYPE &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        !context.packageManager.canRequestPackageInstalls()
      ) {
        val settings = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.fromParts("package", context.packageName, null)
        )
        return@AsyncFunction launchDownloadIntent(
          appContext.currentActivity,
          context,
          settings,
          "needs-install-permission"
        )
      }
      val view = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(file.uri, file.mimeType)
        clipData = ClipData.newRawUri(null, file.uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      launchDownloadIntent(appContext.currentActivity, context, view, "opened")
    }

    AsyncFunction("shareDownloadedFile") { uriOrPath: String, mimeType: String?, title: String ->
      val context = appContext.reactContext ?: error("The app is not active.")
      val file = resolveDownloadForIntent(context, uriOrPath, mimeType)
        ?: return@AsyncFunction downloadStatus("missing")
      val send = Intent(Intent.ACTION_SEND).apply {
        type = file.mimeType
        putExtra(Intent.EXTRA_STREAM, file.uri)
        clipData = ClipData.newRawUri(title, file.uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      if (context.packageManager.queryIntentActivities(send, PackageManager.MATCH_DEFAULT_ONLY).isEmpty()) {
        return@AsyncFunction downloadStatus("no-handler")
      }
      val chooser = Intent.createChooser(send, title).apply {
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      launchDownloadIntent(appContext.currentActivity, context, chooser, "shared")
    }

    OnActivityResult { _, (requestCode) ->
      if (requestCode == 7343) {
        filePreviewPromise?.resolve(null)
        filePreviewPromise = null
      }
    }

    Function("getShowcasePairingUrl") {
      appContext.currentActivity?.intent?.getStringExtra("showcasePairingUrl")
    }

    Function("getShowcaseScene") {
      val storedScene = appContext.reactContext
        ?.filesDir
        ?.resolve("t3-showcase-scene")
        ?.takeIf { it.isFile }
        ?.readText()
        ?.trim()
        ?.takeIf { it.isNotEmpty() }
      storedScene ?: appContext.currentActivity?.intent?.getStringExtra("showcaseScene")
    }

    // The palette is fixed for the whole capture, so it only ever arrives as a
    // launch extra — unlike the scene, which the runner rewrites in place.
    Function("getShowcaseTheme") {
      appContext.currentActivity?.intent?.getStringExtra("showcaseTheme")
    }

    Function("prepareShowcaseCapture") {
      // Android app data is cleared by the host runner before launch.
    }

    Function("markShowcaseReady") { scene: String ->
      appContext.reactContext
        ?.filesDir
        ?.resolve("t3-showcase-ready")
        ?.writeText(scene)
    }
  }
}

private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
private val downloadsRelativePath = "${Environment.DIRECTORY_DOWNLOADS}/Glimmer/"
private val legacyDownloadWriteLock = Any()

private fun downloadMimeType(name: String, supplied: String?): String {
  val extension = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
  val declared = supplied?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT)
  if (extension == "apk" || declared == APK_MIME_TYPE) return APK_MIME_TYPE
  if (!declared.isNullOrEmpty() && declared != "application/octet-stream") return declared
  return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "application/octet-stream"
}

@RequiresApi(Build.VERSION_CODES.Q)
private fun primaryDownloadsUri() = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)

@RequiresApi(Build.VERSION_CODES.Q)
private fun readMediaStoreDownload(context: Context, uri: Uri): Map<String, Any>? {
  val collection = primaryDownloadsUri()
  require(uri.authority == collection.authority &&
    uri.pathSegments.dropLast(1) == collection.pathSegments &&
    uri.lastPathSegment?.toLongOrNull() != null) { "Invalid download URI." }
  val columns = arrayOf(
    MediaStore.Downloads.DISPLAY_NAME,
    MediaStore.Downloads.RELATIVE_PATH,
    MediaStore.Downloads.SIZE,
    MediaStore.Downloads.OWNER_PACKAGE_NAME
  )
  val expectedRelativePath = downloadsRelativePath.trimEnd('/')
  return context.contentResolver.query(uri, columns, null, null, null)?.use { cursor ->
    if (!cursor.moveToFirst()) return@use null
    val displayName = cursor.getString(0) ?: return@use null
    val relativePath = cursor.getString(1) ?: return@use null
    if (relativePath.trimEnd('/') != expectedRelativePath ||
      cursor.getString(3) != context.packageName
    ) {
      null
    } else {
      val declaredSize = cursor.getLong(2)
      val sizeBytes = if (declaredSize > 0L) {
        declaredSize
      } else {
        runCatching {
          context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0L
        }.getOrDefault(0L).coerceAtLeast(0L)
      }
      mapOf(
        "uri" to uri.toString(),
        "displayName" to displayName,
        "relativePath" to relativePath,
        "sizeBytes" to sizeBytes
      )
    }
  }
}

@RequiresApi(Build.VERSION_CODES.Q)
private fun saveMediaStoreDownload(
  context: Context,
  source: Uri,
  name: String,
  mimeType: String
): Map<String, Any> {
  val resolver = context.contentResolver
  val values = ContentValues().apply {
    put(MediaStore.Downloads.DISPLAY_NAME, name)
    put(MediaStore.Downloads.MIME_TYPE, mimeType)
    put(MediaStore.Downloads.RELATIVE_PATH, downloadsRelativePath)
    put(MediaStore.Downloads.IS_PENDING, 1)
  }
  val target = resolver.insert(primaryDownloadsUri(), values)
    ?: error("Could not create the download.")
  return runCatching {
    val input = resolver.openInputStream(source) ?: error("The temporary download is missing.")
    val size = input.use { from ->
      val output = resolver.openOutputStream(target) ?: error("Could not write the download.")
      output.use { from.copyTo(it) }
    }
    val published = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
    check(resolver.update(target, published, null, null) == 1) { "Could not publish the download." }
    // MediaStore resolves filename collisions. Read the final name after publishing.
    val stored = readMediaStoreDownload(context, target) ?: error("Could not read the saved download.")
    stored + ("sizeBytes" to size)
  }.onFailure { runCatching { resolver.delete(target, null, null) } }.getOrThrow()
}

@Suppress("DEPRECATION")
private fun legacyDownloadsDir() =
  File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Glimmer")

private fun fileFromUri(uri: Uri): File? = when (uri.scheme) {
  "file", null -> uri.path?.let { File(it).canonicalFile }
  else -> null
}

private fun legacyPublicDownload(uri: Uri): File? =
  fileFromUri(uri)?.takeIf { it.parentFile == legacyDownloadsDir().canonicalFile }

private fun localDownload(context: Context, uri: Uri): File? {
  val file = fileFromUri(uri) ?: return null
  return file.takeIf {
    it.startsWith(context.filesDir.resolve("glimmer-downloads").canonicalFile) ||
      it.startsWith(context.cacheDir.resolve("file-transfer").canonicalFile)
  }
}

private fun publicFileInfo(file: File, size: Long = file.length()): Map<String, Any> =
  mapOf(
    "uri" to Uri.fromFile(file).toString(),
    "displayName" to file.name,
    "relativePath" to downloadsRelativePath,
    "sizeBytes" to size
  )

private fun saveLegacyPublicDownload(context: Context, source: Uri, name: String): Map<String, Any> {
  val directory = legacyDownloadsDir()
  check(directory.isDirectory || directory.mkdirs()) { "Could not create the download directory." }
  val temporary = File.createTempFile(".glimmer-", ".part", directory)
  try {
    val input = context.contentResolver.openInputStream(source)
      ?: error("The temporary download is missing.")
    val size = input.use { from -> temporary.outputStream().use { from.copyTo(it) } }
    val file = synchronized(legacyDownloadWriteLock) {
      val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
      val stem = name.substring(0, dot)
      val suffix = name.substring(dot)
      var destination = directory.resolve(name)
      var index = 1
      while (!destination.createNewFile()) {
        destination = directory.resolve("$stem (${index++})$suffix")
      }
      if (!temporary.renameTo(destination)) {
        destination.delete()
        error("Could not publish the download.")
      }
      destination
    }
    MediaScannerConnection.scanFile(context, arrayOf(file.absolutePath), null, null)
    return publicFileInfo(file, size)
  } finally {
    temporary.delete()
  }
}

private data class DownloadIntentFile(val uri: Uri, val mimeType: String)

private fun resolveDownloadForIntent(
  context: Context,
  uriOrPath: String,
  mimeType: String?
): DownloadIntentFile? {
  val uri = if (uriOrPath.startsWith("/")) Uri.fromFile(File(uriOrPath)) else Uri.parse(uriOrPath)
  if (uri.scheme == "content") {
    val resolver = context.contentResolver
    try {
      resolver.openFileDescriptor(uri, "r")?.use { } ?: return null
    } catch (_: FileNotFoundException) {
      return null
    } catch (_: SecurityException) {
      return null
    } catch (_: IllegalArgumentException) {
      return null
    }
    val name = resolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }.orEmpty()
    val declared = downloadMimeType(name, mimeType)
    val type = if (declared == "application/octet-stream") {
      downloadMimeType(name, resolver.getType(uri))
    } else {
      declared
    }
    return DownloadIntentFile(uri, type)
  }
  val file = fileFromUri(uri)?.takeIf(File::isFile) ?: return null
  val authority = if (legacyPublicDownload(uri) != null) {
    "GlimmerDownloadsFileProvider"
  } else {
    "FileSystemFileProvider"
  }
  val contentUri = FileProvider.getUriForFile(context, "${context.packageName}.$authority", file)
  return DownloadIntentFile(contentUri, downloadMimeType(file.name, mimeType))
}

private fun downloadStatus(status: String) = mapOf("status" to status)

private fun launchDownloadIntent(
  activity: Activity?,
  context: Context,
  intent: Intent,
  status: String
): Map<String, String> {
  return try {
    if (activity != null) {
      activity.startActivity(intent)
    } else {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    downloadStatus(status)
  } catch (_: ActivityNotFoundException) {
    downloadStatus("no-handler")
  }
}

// Android 10+ lets apps add their own media without a storage permission.
@RequiresApi(Build.VERSION_CODES.Q)
private fun saveImageToPictures(context: Context, source: Uri, mimeType: String, name: String) {
  val resolver = context.contentResolver
  val values = ContentValues().apply {
    put(MediaStore.Images.Media.DISPLAY_NAME, name)
    put(MediaStore.Images.Media.MIME_TYPE, mimeType)
    put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/T3 Code")
    put(MediaStore.Images.Media.IS_PENDING, 1)
  }
  val target = resolver.insert(
    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
    values
  ) ?: error("Could not create the image in Pictures.")
  runCatching {
    val input = resolver.openInputStream(source) ?: error("The image is no longer available.")
    input.use { from ->
      val output = resolver.openOutputStream(target) ?: error("Could not write the image.")
      output.use { from.copyTo(it) }
    }
    resolver.update(
      target,
      ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) },
      null,
      null
    )
  }.onFailure { resolver.delete(target, null, null) }.getOrThrow()
}

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// One version for the whole project: package.json.
val appVersion: String = (groovy.json.JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>)["version"] as String
val (vMajor, vMinor, vPatch) = appVersion.split(".").map { it.toInt() }

android {
    namespace = "ch.inyourfacecomedy.timer"
    compileSdk = 35

    defaultConfig {
        applicationId = "ch.inyourfacecomedy.timer"
        minSdk = 30
        targetSdk = 35
        versionCode = vMajor * 10000 + vMinor * 100 + vPatch
        versionName = appVersion
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    androidResources {
        // Photos, fonts and the logo are already compressed.
        noCompress += listOf("jpg", "png", "gif", "woff2")
    }
}

dependencies {
    implementation("org.nanohttpd:nanohttpd:2.3.1")
}

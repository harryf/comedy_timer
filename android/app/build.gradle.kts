plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ch.inyourfacecomedy.timer"
    compileSdk = 35

    defaultConfig {
        applicationId = "ch.inyourfacecomedy.timer"
        minSdk = 30
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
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

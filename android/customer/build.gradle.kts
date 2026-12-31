import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}
// The Play Store upload key. The file is never in git; without it a release build comes out unsigned.
val uploadKey = Properties().apply { rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }
// The app's own Google Maps key, restricted to this package. Without it the live map uses OpenStreetMap.
val mapsKey = providers.gradleProperty("sukoon.mapsKey").orNull
    ?: Properties().apply { rootProject.file("local.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }.getProperty("sukoon.mapsKey").orEmpty()
android {
    namespace = "com.sukoonmart.customer"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.sukoonmart.customer"
        minSdk = 26
        targetSdk = 36
        versionCode = 16
        versionName = "1.5.0"
        manifestPlaceholders["mapsKey"] = mapsKey
        buildConfigField("boolean", "GOOGLE_MAP", "${mapsKey.isNotBlank()}")
    }
    signingConfigs {
        if (!uploadKey.isEmpty) create("upload") {
            storeFile = file(uploadKey.getProperty("storeFile"))
            storePassword = uploadKey.getProperty("storePassword")
            keyAlias = uploadKey.getProperty("keyAlias")
            keyPassword = uploadKey.getProperty("keyPassword")
        }
    }
    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("upload")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
}
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
dependencies {
    implementation(project(":core"))
    implementation(project(":vendor"))
    implementation(libs.maps.compose)
    implementation(libs.firebase.messaging)
}

package com.darineh.ashpazbashi

import android.os.Bundle
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(BazaarPlugin::class.java)
        super.onCreate(savedInstanceState)

        // The way back goes through the pages of the app first, and leaves it from the first one.
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val pages = bridge.webView
                    if (pages.canGoBack()) pages.goBack() else moveTaskToBack(true)
                }
            },
        )
    }
}

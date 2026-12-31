package com.darineh.ashpazbashi

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import ir.cafebazaar.poolakey.Connection
import ir.cafebazaar.poolakey.Payment
import ir.cafebazaar.poolakey.config.PaymentConfiguration
import ir.cafebazaar.poolakey.config.SecurityCheck
import ir.cafebazaar.poolakey.entity.PurchaseInfo
import ir.cafebazaar.poolakey.exception.BazaarNotFoundException
import ir.cafebazaar.poolakey.exception.BazaarNotSupportedException
import ir.cafebazaar.poolakey.exception.DisconnectException
import ir.cafebazaar.poolakey.exception.IAPNotSupportedException
import ir.cafebazaar.poolakey.exception.SubsNotSupportedException
import ir.cafebazaar.poolakey.request.PurchaseRequest

/**
 * The subscriptions of Cafe Bazaar for the pages of the app (web/src/billing.ts). It only brings the token of a
 * purchase; the server asks Bazaar about every one of them. That is why the check on the phone is off: it could only
 * repeat that, and the app would have to carry the key for it.
 */
@CapacitorPlugin(name = "Bazaar")
class BazaarPlugin : Plugin() {
    private val payment by lazy {
        Payment(context.applicationContext, PaymentConfiguration(localSecurityCheck = SecurityCheck.Disable))
    }

    @PluginMethod
    fun prices(call: PluginCall) {
        val ids = call.getArray("productIds")?.toList<String>() ?: return call.reject("productIds", "failed")
        connected(call) { answer ->
            payment.getSubscriptionSkuDetails(ids) {
                getSkuDetailsSucceed { found ->
                    val prices = JSArray()
                    found.forEach { prices.put(JSObject().put("productId", it.sku).put("price", it.price)) }
                    answer.succeed(JSObject().put("prices", prices))
                }
                getSkuDetailsFailed { answer.fail(it) }
            }
        }
    }

    @PluginMethod
    fun subscribe(call: PluginCall) {
        val id = call.getString("productId") ?: return call.reject("productId", "failed")
        connected(call) { answer ->
            payment.subscribeProduct(activity.activityResultRegistry, PurchaseRequest(id)) {
                purchaseSucceed { answer.succeed(describe(it)) }
                purchaseCanceled { answer.refuse("cancelled") }
                purchaseFailed { answer.fail(it) }
                failedToBeginFlow { answer.fail(it) }
            }
        }
    }

    @PluginMethod
    fun owned(call: PluginCall) {
        connected(call) { answer ->
            payment.getSubscribedProducts {
                querySucceed { found ->
                    val purchases = JSArray()
                    found.forEach { purchases.put(describe(it)) }
                    answer.succeed(JSObject().put("purchases", purchases))
                }
                queryFailed { answer.fail(it) }
            }
        }
    }

    private fun describe(purchase: PurchaseInfo): JSObject =
        JSObject().put("productId", purchase.productId).put("purchaseToken", purchase.purchaseToken)

    /** Each call connects and disconnects: a purchase is rare, and no service stays bound behind the app. */
    private fun connected(call: PluginCall, work: (Answer) -> Unit) {
        activity.runOnUiThread {
            val answer = Answer(call)
            answer.connection =
                payment.connect {
                    connectionSucceed { work(answer) }
                    connectionFailed { answer.fail(it) }
                    disconnected { answer.fail(DisconnectException()) }
                }
        }
    }

    /** Bazaar may call back twice, such as a failure after a cancellation; the first one counts. */
    private class Answer(private val call: PluginCall) {
        var connection: Connection? = null
        private var isOver = false

        fun succeed(data: JSObject) = once { call.resolve(data) }

        fun refuse(code: String) = once { call.reject(code, code) }

        fun fail(problem: Throwable) =
            refuse(
                when (problem) {
                    is BazaarNotFoundException,
                    is BazaarNotSupportedException,
                    is IAPNotSupportedException,
                    is SubsNotSupportedException,
                    -> "missing"
                    else -> "failed"
                },
            )

        private fun once(tell: () -> Unit) {
            if (isOver) return
            isOver = true
            tell()
            connection?.disconnect()
        }
    }
}

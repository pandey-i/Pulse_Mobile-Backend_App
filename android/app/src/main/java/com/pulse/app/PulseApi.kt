package com.pulse.app

import com.google.gson.annotations.SerializedName
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

private const val BASE_URL = "http://10.0.2.2:3000/"

data class OtpRequestBody(val phone: String)
data class OtpRequestResponse(
    val message: String,
    @SerializedName("dev_otp") val devOtp: String,
    @SerializedName("expires_in_sec") val expiresInSec: Int
)

data class OtpVerifyBody(val phone: String, val code: String)
data class CallerDto(val id: String, val phone: String, val balance: Int)
data class OtpVerifyResponse(
    val token: String,
    @SerializedName("refresh_token") val refreshToken: String,
    @SerializedName("expires_in_sec") val expiresInSec: Int,
    val caller: CallerDto
)

data class RefreshBody(@SerializedName("refresh_token") val refreshToken: String)
data class RefreshResponse(
    val token: String,
    @SerializedName("refresh_token") val refreshToken: String,
    @SerializedName("expires_in_sec") val expiresInSec: Int
)

data class ListenerDto(val id: String, val name: String)
data class WalletResponse(
    val balance: Int,
    val currency: String,
    val listeners: List<ListenerDto>
)

data class ListenersPageResponse(
    val items: List<ListenerDto>,
    val page: Int,
    val limit: Int,
    val total: Int,
    @SerializedName("total_pages") val totalPages: Int
)

data class TopUpBody(val amount: Int)
data class TopUpResponse(val balance: Int, val currency: String)

data class StartCallBody(@SerializedName("listener_id") val listenerId: String)

data class CallSnapshot(
    @SerializedName("call_id") val callId: String,
    @SerializedName("listener_id") val listenerId: String,
    @SerializedName("listener_name") val listenerName: String,
    val status: String,
    @SerializedName("end_reason") val endReason: String?,
    @SerializedName("elapsed_sec") val elapsedSec: Int,
    @SerializedName("billed_minutes") val billedMinutes: Int,
    @SerializedName("remaining_balance") val remainingBalance: Int
)

interface PulseApi {
    @POST("auth/otp/request")
    suspend fun requestOtp(@Body body: OtpRequestBody): Response<OtpRequestResponse>

    @POST("auth/otp/verify")
    suspend fun verifyOtp(@Body body: OtpVerifyBody): Response<OtpVerifyResponse>

    @POST("auth/refresh")
    suspend fun refreshToken(@Body body: RefreshBody): Response<RefreshResponse>

    @GET("wallet")
    suspend fun getWallet(@Header("Authorization") auth: String): Response<WalletResponse>

    @GET("listeners")
    suspend fun getListeners(
        @Header("Authorization") auth: String,
        @Query("q") query: String,
        @Query("page") page: Int,
        @Query("limit") limit: Int = 3
    ): Response<ListenersPageResponse>

    @POST("wallet/topups")
    suspend fun topUp(
        @Header("Authorization") auth: String,
        @Body body: TopUpBody
    ): Response<TopUpResponse>

    @POST("calls")
    suspend fun startCall(
        @Header("Authorization") auth: String,
        @Body body: StartCallBody
    ): Response<CallSnapshot>

    @POST("calls/{id}/heartbeat")
    suspend fun heartbeat(
        @Header("Authorization") auth: String,
        @Path("id") callId: String
    ): Response<CallSnapshot>

    @POST("calls/{id}/end")
    suspend fun endCall(
        @Header("Authorization") auth: String,
        @Path("id") callId: String
    ): Response<CallSnapshot>
}

object ApiClient {
    val api: PulseApi by lazy {
        Retrofit.Builder()
            .baseUrl(BASE_URL)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(PulseApi::class.java)
    }
}
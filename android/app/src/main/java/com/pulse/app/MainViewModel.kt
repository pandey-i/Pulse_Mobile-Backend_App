package com.pulse.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import retrofit2.Response

enum class Screen { LOGIN, HOME, IN_CALL }

data class UiState(
    val screen: Screen = Screen.LOGIN,
    val phone: String = "+910000000001",
    val otpInput: String = "",
    val devOtpHint: String? = null,
    val token: String? = null,
    val refreshToken: String? = null,
    val balance: Int = 0,
    val listeners: List<ListenerDto> = emptyList(),
    val searchQuery: String = "",
    val currentPage: Int = 1,
    val totalPages: Int = 1,
    val activeCall: CallSnapshot? = null,
    val isLoading: Boolean = false,
    val isStartingCall: Boolean = false,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

class MainViewModel : ViewModel() {
    private val api = ApiClient.api
    private val _uiState = MutableStateFlow(UiState())
    val uiState: StateFlow<UiState> = _uiState.asStateFlow()

    private var heartbeatJob: Job? = null

    fun onPhoneChange(value: String) {
        _uiState.update { it.copy(phone = value, errorMessage = null) }
    }

    fun onOtpChange(value: String) {
        _uiState.update { it.copy(otpInput = value, errorMessage = null) }
    }

    fun onSearchQueryChange(query: String) {
        _uiState.update { it.copy(searchQuery = query, currentPage = 1) }
        loadListeners(query = query, page = 1)
    }

    fun nextPage() {
        val state = _uiState.value
        if (state.currentPage < state.totalPages) {
            loadListeners(query = state.searchQuery, page = state.currentPage + 1)
        }
    }

    fun prevPage() {
        val state = _uiState.value
        if (state.currentPage > 1) {
            loadListeners(query = state.searchQuery, page = state.currentPage - 1)
        }
    }

    fun requestOtp() {
        val phone = _uiState.value.phone.trim()
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, statusMessage = null) }
            try {
                val res = api.requestOtp(OtpRequestBody(phone))
                if (res.isSuccessful && res.body() != null) {
                    val body = res.body()!!
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            devOtpHint = body.devOtp,
                            otpInput = body.devOtp,
                            statusMessage = "Mock OTP sent (dev_otp: ${body.devOtp})"
                        )
                    }
                } else {
                    _uiState.update { it.copy(isLoading = false, errorMessage = parseError(res)) }
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(isLoading = false, errorMessage = "Network error: ${e.message}") }
            }
        }
    }

    fun verifyOtp() {
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            try {
                val res = api.verifyOtp(OtpVerifyBody(state.phone.trim(), state.otpInput.trim()))
                if (res.isSuccessful && res.body() != null) {
                    val body = res.body()!!
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            token = body.token,
                            refreshToken = body.refreshToken,
                            balance = body.caller.balance,
                            screen = Screen.HOME,
                            statusMessage = "Logged in as ${body.caller.phone}"
                        )
                    }
                    refreshWallet()
                    loadListeners(query = "", page = 1)
                } else {
                    _uiState.update { it.copy(isLoading = false, errorMessage = parseError(res)) }
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(isLoading = false, errorMessage = "Network error: ${e.message}") }
            }
        }
    }

    fun refreshWallet() {
        viewModelScope.launch {
            try {
                val res = withAutoRefresh { auth -> api.getWallet(auth) } ?: return@launch
                if (res.isSuccessful && res.body() != null) {
                    _uiState.update { it.copy(balance = res.body()!!.balance) }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun loadListeners(query: String = _uiState.value.searchQuery, page: Int = _uiState.value.currentPage) {
        viewModelScope.launch {
            try {
                val res = withAutoRefresh { auth ->
                    api.getListeners(auth, query = query, page = page, limit = 3)
                } ?: return@launch

                if (res.isSuccessful && res.body() != null) {
                    val body = res.body()!!
                    _uiState.update {
                        it.copy(
                            listeners = body.items,
                            currentPage = body.page,
                            totalPages = body.totalPages
                        )
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun topUp(amount: Int) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null, statusMessage = null) }
            try {
                val res = withAutoRefresh { auth -> api.topUp(auth, TopUpBody(amount)) }
                if (res != null && res.isSuccessful && res.body() != null) {
                    val newBalance = res.body()!!.balance
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            balance = newBalance,
                            statusMessage = "Added ₹$amount. Wallet balance: ₹$newBalance"
                        )
                    }
                } else if (res != null) {
                    _uiState.update { it.copy(isLoading = false, errorMessage = parseError(res)) }
                }
            } catch (e: Exception) {
                _uiState.update { it.copy(isLoading = false, errorMessage = "Network error: ${e.message}") }
            }
        }
    }

    fun startCall(listenerId: String) {
        if (_uiState.value.isStartingCall || _uiState.value.activeCall != null) return

        _uiState.update { it.copy(isStartingCall = true, errorMessage = null, statusMessage = null) }

        viewModelScope.launch {
            try {
                val res = withAutoRefresh { auth -> api.startCall(auth, StartCallBody(listenerId)) }
                if (res != null && res.isSuccessful && res.body() != null) {
                    val snapshot = res.body()!!
                    _uiState.update {
                        it.copy(
                            isStartingCall = false,
                            activeCall = snapshot,
                            balance = snapshot.remainingBalance,
                            screen = Screen.IN_CALL
                        )
                    }
                    startHeartbeatLoop(snapshot.callId)
                } else if (res != null) {
                    _uiState.update {
                        it.copy(isStartingCall = false, errorMessage = parseError(res))
                    }
                } else {
                    _uiState.update { it.copy(isStartingCall = false) }
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(isStartingCall = false, errorMessage = "Network error: ${e.message}")
                }
            }
        }
    }

    private fun startHeartbeatLoop(callId: String) {
        heartbeatJob?.cancel()
        heartbeatJob = viewModelScope.launch {
            while (isActive) {
                delay(15_000)
                try {
                    val res = withAutoRefresh { auth -> api.heartbeat(auth, callId) } ?: break
                    if (res.isSuccessful && res.body() != null) {
                        val snapshot = res.body()!!
                        if (snapshot.status == "ENDED") {
                            finishCallLocally(
                                snapshot,
                                message = if (snapshot.endReason == "INSUFFICIENT_BALANCE") {
                                    "Call auto-ended: wallet balance reached ₹0"
                                } else {
                                    "Call ended"
                                }
                            )
                            break
                        } else {
                            _uiState.update {
                                it.copy(
                                    activeCall = snapshot,
                                    balance = snapshot.remainingBalance
                                )
                            }
                        }
                    }
                } catch (_: Exception) {
                }
            }
        }
    }

    fun endCall() {
        val callId = _uiState.value.activeCall?.callId ?: return
        heartbeatJob?.cancel()

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }
            try {
                val res = withAutoRefresh { auth -> api.endCall(auth, callId) }
                if (res != null && res.isSuccessful && res.body() != null) {
                    finishCallLocally(res.body()!!, "Call ended (${res.body()!!.billedMinutes} min billed)")
                } else {
                    _uiState.update {
                        it.copy(isLoading = false, screen = Screen.HOME, activeCall = null)
                    }
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        screen = Screen.HOME,
                        activeCall = null,
                        errorMessage = "End call error: ${e.message}"
                    )
                }
            }
            refreshWallet()
        }
    }

    /**
     * Executes an authenticated call. If the server returns 401 (expired access token),
     * rotates tokens via POST /auth/refresh and retries the original request once.
     */
    private suspend fun <T> withAutoRefresh(
        call: suspend (String) -> Response<T>
    ): Response<T>? {
        val currentToken = _uiState.value.token ?: return null
        val firstRes = call("Bearer $currentToken")
        if (firstRes.code() != 401) return firstRes

        val currentRefresh = _uiState.value.refreshToken ?: return firstRes
        val refreshRes = api.refreshToken(RefreshBody(currentRefresh))
        if (refreshRes.isSuccessful && refreshRes.body() != null) {
            val rotated = refreshRes.body()!!
            _uiState.update {
                it.copy(token = rotated.token, refreshToken = rotated.refreshToken)
            }
            return call("Bearer ${rotated.token}")
        }

        // Refresh failed -> force re-login
        heartbeatJob?.cancel()
        _uiState.update {
            it.copy(
                token = null,
                refreshToken = null,
                activeCall = null,
                isLoading = false,
                isStartingCall = false,
                screen = Screen.LOGIN,
                errorMessage = "Session expired. Please log in again."
            )
        }
        return null
    }

    private fun finishCallLocally(snapshot: CallSnapshot, message: String) {
        heartbeatJob?.cancel()
        _uiState.update {
            it.copy(
                isLoading = false,
                activeCall = null,
                balance = snapshot.remainingBalance,
                screen = Screen.HOME,
                statusMessage = message
            )
        }
    }

    private fun parseError(response: Response<*>): String {
        return try {
            val raw = response.errorBody()?.string() ?: return "Request failed (${response.code()})"
            JSONObject(raw).optString("error", "Request failed (${response.code()})")
        } catch (_: Exception) {
            "Request failed (${response.code()})"
        }
    }

    override fun onCleared() {
        super.onCleared()
        heartbeatJob?.cancel()
    }
}
package com.pulse.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    PulseApp()
                }
            }
        }
    }
}

@Composable
fun PulseApp(vm: MainViewModel = viewModel()) {
    val state by vm.uiState.collectAsState()

    when (state.screen) {
        Screen.LOGIN -> LoginScreen(
            state = state,
            onPhoneChange = vm::onPhoneChange,
            onOtpChange = vm::onOtpChange,
            onRequestOtp = vm::requestOtp,
            onVerifyOtp = vm::verifyOtp
        )

        Screen.HOME -> HomeScreen(
            state = state,
            onTopUp = vm::topUp,
            onStartCall = vm::startCall,
            onSearchChange = vm::onSearchQueryChange,
            onPrevPage = vm::prevPage,
            onNextPage = vm::nextPage
        )

        Screen.IN_CALL -> InCallScreen(
            state = state,
            onEndCall = vm::endCall
        )
    }
}

@Composable
fun LoginScreen(
    state: UiState,
    onPhoneChange: (String) -> Unit,
    onOtpChange: (String) -> Unit,
    onRequestOtp: () -> Unit,
    onVerifyOtp: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.Center
    ) {
        Text("Pulse", style = MaterialTheme.typography.headlineLarge)
        Text("Paid Audio Call Demo", style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.height(24.dp))

        OutlinedTextField(
            value = state.phone,
            onValueChange = onPhoneChange,
            label = { Text("Phone Number") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))

        OutlinedButton(
            onClick = onRequestOtp,
            enabled = !state.isLoading,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Send Mock OTP")
        }

        Spacer(Modifier.height(16.dp))

        OutlinedTextField(
            value = state.otpInput,
            onValueChange = onOtpChange,
            label = { Text("6-Digit OTP") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))

        Button(
            onClick = onVerifyOtp,
            enabled = !state.isLoading && state.otpInput.isNotBlank(),
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Verify & Login")
        }

        StatusBanners(state.statusMessage, state.errorMessage)
    }
}

@Composable
fun HomeScreen(
    state: UiState,
    onTopUp: (Int) -> Unit,
    onStartCall: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onPrevPage: () -> Unit,
    onNextPage: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Spacer(Modifier.height(16.dp))
        Text("Wallet", style = MaterialTheme.typography.headlineMedium)

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(20.dp)) {
                Text("Available Balance", style = MaterialTheme.typography.labelLarge)
                Text("₹${state.balance}", style = MaterialTheme.typography.displaySmall)
                Text("Rate: ₹1 / started minute", style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(onClick = { onTopUp(2) }, enabled = !state.isLoading) {
                        Text("+ ₹2")
                    }
                    OutlinedButton(onClick = { onTopUp(5) }, enabled = !state.isLoading) {
                        Text("+ ₹5")
                    }
                }
            }
        }

        Text("Listeners", style = MaterialTheme.typography.titleLarge)

        OutlinedTextField(
            value = state.searchQuery,
            onValueChange = onSearchChange,
            label = { Text("Search listeners...") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        if (state.listeners.isEmpty()) {
            Text("No listeners match \"${state.searchQuery}\"", style = MaterialTheme.typography.bodyMedium)
        } else {
            state.listeners.forEach { listener ->
                Card(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(listener.name, style = MaterialTheme.typography.titleMedium)
                            Text("Online • ₹1/min", style = MaterialTheme.typography.bodySmall)
                        }
                        Button(
                            onClick = { onStartCall(listener.id) },
                            enabled = !state.isStartingCall
                        ) {
                            Text(if (state.isStartingCall) "Connecting..." else "Call")
                        }
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            OutlinedButton(
                onClick = onPrevPage,
                enabled = state.currentPage > 1
            ) {
                Text("Prev")
            }
            Text("Page ${state.currentPage} of ${state.totalPages}", style = MaterialTheme.typography.bodyMedium)
            OutlinedButton(
                onClick = onNextPage,
                enabled = state.currentPage < state.totalPages
            ) {
                Text("Next")
            }
        }

        StatusBanners(state.statusMessage, state.errorMessage)
    }
}

@Composable
fun InCallScreen(
    state: UiState,
    onEndCall: () -> Unit
) {
    val call = state.activeCall
    val elapsed = call?.elapsedSec ?: 0
    val minutes = elapsed / 60
    val seconds = elapsed % 60

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text("In Call with ${call?.listenerName ?: "Listener"}", style = MaterialTheme.typography.headlineMedium)
        Spacer(Modifier.height(8.dp))
        Text("Server-synced every 15s (mock audio)", style = MaterialTheme.typography.bodySmall)

        Spacer(Modifier.height(32.dp))

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Elapsed Time (Server)", style = MaterialTheme.typography.labelLarge)
                Text(
                    text = "%02d:%02d".format(minutes, seconds),
                    style = MaterialTheme.typography.displayMedium
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    "Remaining Balance: ₹${call?.remainingBalance ?: state.balance}",
                    style = MaterialTheme.typography.titleLarge
                )
                Text(
                    "Billed Minutes: ${call?.billedMinutes ?: 1}",
                    style = MaterialTheme.typography.bodyMedium
                )
            }
        }

        Spacer(Modifier.height(32.dp))

        Button(
            onClick = onEndCall,
            enabled = !state.isLoading,
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("End Call")
        }
    }
}

@Composable
fun StatusBanners(status: String?, error: String?) {
    if (!status.isNullOrBlank()) {
        Spacer(Modifier.height(8.dp))
        Text(status, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium)
    }
    if (!error.isNullOrBlank()) {
        Spacer(Modifier.height(8.dp))
        Text(error, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    }
}
package com.johndelong.oriel.google;

import android.app.PendingIntent;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;

/**
 * Google sign-in through Android's own account picker. Google refuses to sign
 * in inside a WebView and won't redirect to a home network address, so this
 * gets a one-time code that the Oriel server trades for the account's tokens.
 */
@CapacitorPlugin(name = "OrielGoogle")
public class GooglePlugin extends Plugin {

    private ActivityResultLauncher<IntentSenderRequest> launcher;
    private PluginCall pending;

    @Override
    public void load() {
        launcher = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), this::finish);
    }

    /** Resolves with `code`, or without one if the person backed out. */
    @PluginMethod
    public void signIn(PluginCall call) {
        String clientId = call.getString("clientId");
        JSArray scopeNames = call.getArray("scopes");
        if (clientId == null || scopeNames == null) {
            call.reject("clientId and scopes are required");
            return;
        }
        List<Scope> scopes = new ArrayList<>();
        try {
            for (Object name : scopeNames.toList()) scopes.add(new Scope((String) name));
        } catch (JSONException | ClassCastException e) {
            call.reject("scopes must be a list of strings");
            return;
        }

        // Without SELECT_ACCOUNT a second family member would silently get the
        // first one's account. Without CONSENT Google omits the refresh token
        // when an account is added again.
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(scopes)
            .requestOfflineAccess(clientId)
            .setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT | AuthorizationRequest.Prompt.CONSENT)
            .build();
        Identity.getAuthorizationClient(getActivity())
            .authorize(request)
            .addOnSuccessListener(result -> {
                PendingIntent screen = result.getPendingIntent();
                if (screen == null) {
                    resolve(call, result);
                    return;
                }
                if (pending != null) pending.resolve();
                pending = call;
                launcher.launch(new IntentSenderRequest.Builder(screen.getIntentSender()).build());
            })
            .addOnFailureListener(e -> reject(call, e));
    }

    private void finish(ActivityResult activityResult) {
        PluginCall call = pending;
        pending = null;
        if (call == null) return;
        // Backing out can return nothing at all, which Google's client reports
        // as an internal error.
        if (activityResult.getData() == null) {
            call.resolve();
            return;
        }
        try {
            resolve(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(activityResult.getData()));
        } catch (ApiException e) {
            reject(call, e);
        }
    }

    private static void resolve(PluginCall call, AuthorizationResult result) {
        JSObject response = new JSObject();
        response.put("code", result.getServerAuthCode());
        call.resolve(response);
    }

    private static void reject(PluginCall call, Exception e) {
        int status = e instanceof ApiException api ? api.getStatusCode() : CommonStatusCodes.ERROR;
        if (status == CommonStatusCodes.CANCELED) call.resolve();
        else if (status == CommonStatusCodes.DEVELOPER_ERROR) {
            call.reject("Google does not recognize this app. Check its package name and SHA-1 in Google Cloud Console.", e);
        } else call.reject("Google sign-in failed: " + e.getMessage(), e);
    }
}

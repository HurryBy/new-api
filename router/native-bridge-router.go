package router

import (
	"github.com/QuantumNous/new-api/controller"

	"github.com/gin-gonic/gin"
)

// SetNativeBridgeRouter registers the private loopback API of the Rust relay
// core. It stays unregistered unless NEW_API_NATIVE_SECRET is configured.
func SetNativeBridgeRouter(router *gin.Engine) {
	secret := controller.NativeBridgeSecret()
	if secret == "" {
		return
	}
	bridge := router.Group("/internal/native/v1")
	bridge.Use(controller.NativeBridgeAuth(secret))
	bridge.GET("/snapshot", controller.GetNativeBridgeSnapshot)
	bridge.POST("/upstream-error", controller.PostNativeBridgeUpstreamError)
	bridge.POST("/quota-notify", controller.PostNativeBridgeQuotaNotify)
}

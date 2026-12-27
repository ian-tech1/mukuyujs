# Tab background NOT FIXED on Ian phone — root + fix
Roots: (1) SW cache v1 cache-first, register no updateViaCache/update/controllerchange — phone pinned old bundle. (2) #153 scene z0 behind opaque bg-paper root/header/cards covering phone, centre wash .94, 16px margins — invisible.
Fix: SW v2 cache, updateViaCache none, update on focus/visible, controllerchange reload once. Root transparent, saturated full-screen related scene, header related tint, opaque cards letters, guaranteed visible related headline band under header pulsing every tap, pointerdown all tabs unchanged.

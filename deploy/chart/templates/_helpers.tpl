{{- define "tabloom.labels" -}}
app.kubernetes.io/name: tabloom
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
{{- define "tabloom.path" -}}
/{{ trimAll "/" .Values.path }}
{{- end }}
{{- define "tabloom.url" -}}
{{- $path := include "tabloom.path" . -}}
https://{{ required "請設定 host。" .Values.host }}{{ if ne $path "/" }}{{ $path }}/{{ end }}
{{- end }}
{{- define "tabloom.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag }}
{{- end }}
{{- define "tabloom.pullSecrets" -}}
{{- with .Values.imagePullSecrets }}
imagePullSecrets:
{{- range . }}
  - name: {{ . }}
{{- end }}
{{- end }}
{{- end }}
{{- define "tabloom.podSecurity" -}}
runAsNonRoot: true
seccompProfile: { type: RuntimeDefault }
{{- end }}
{{- define "tabloom.containerSecurity" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities: { drop: [ALL] }
{{- end }}

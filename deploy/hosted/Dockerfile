# 和 tabloom 放在同一個應用程式平台裡的 PostgreSQL：不用 root，備份與還原經由 tabloom 的畫面。說明見 docs/platform.md。
FROM postgres:18
LABEL org.opencontainers.image.source=https://github.com/dc-dept/tabloom
COPY --chmod=755 start.sh /usr/local/bin/tabloom-start
COPY --chmod=755 backup.sh /usr/local/bin/tabloom-backup
COPY --chmod=755 init.sh /docker-entrypoint-initdb.d/
# 只有用 root 啟動才需要；拿掉就少一批要跟著修的漏洞。
RUN rm -f /usr/local/bin/gosu
USER 999:999
ENTRYPOINT ["tabloom-start"]
CMD []

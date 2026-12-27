FROM python:3.14-alpine
RUN apk add --no-cache tzdata
COPY sync.py /sync.py
ENV PYTHONUNBUFFERED=1
CMD ["python", "/sync.py"]

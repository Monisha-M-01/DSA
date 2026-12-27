CC      = gcc
CFLAGS  = -std=c11 -O2 -Wall -Wextra -pedantic
LDFLAGS = -lm

SRCS    = $(wildcard *.c)
HEADERS = $(wildcard *.h)
OBJS    = $(SRCS:.c=.o)
TARGET  = evac_engine

all: $(TARGET)

$(TARGET): $(OBJS)
	$(CC) $(CFLAGS) -o $@ $^ $(LDFLAGS)

%.o: %.c $(HEADERS)
	$(CC) $(CFLAGS) -c $< -o $@

clean:
ifeq ($(OS),Windows_NT)
	del /Q $(OBJS) $(TARGET) $(TARGET).exe 2>nul || exit 0
else
	rm -f $(OBJS) $(TARGET) $(TARGET).exe
endif

.PHONY: all clean
